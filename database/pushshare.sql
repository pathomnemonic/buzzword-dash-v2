-- ================================================================
-- Dx Dash push and share: the in app inbox, server held friend challenges, and the notification
-- writes on a referral redemption. Safe to run again.
--
-- Run AFTER database/pro.sql, database/referral.sql, and the push and share foundation migration
-- (push-share-foundation/supabase/migrations/2026-12-02_push_share_foundation.sql, which owns
-- public.notification_preferences and public.notification_outbox on the shared project).
--
-- What lives here:
--   app_inbox      — notices that always land in the app (a referral credit is good news, not
--                    urgent news: it is recorded here whether or not a push ever fires).
--   dx_challenges  — a friend challenge held by the server. The share link carries only an
--                    unguessable token; resolving it returns the seed, the card count and the
--                    card ids, never a result and never an answer. The creator's result is
--                    stored here and is handed out only by complete_challenge, to the player
--                    who just played the same cases, for the side by side comparison.
--   claim_referral — REPLACED below (same body as database/referral.sql plus the inbox and
--                    outbox writes). Keep the two copies in step: referral.sql is the base
--                    text, this file is the live shape once both have run.
--
-- Push rule (settled plan, ruling 2): a push row is written only when the recipient has an
-- enabled row in notification_preferences for the category. Both categories here
-- ('referral.credited', 'challenge.received') are opt in and off by default; the send-push
-- dispatcher's own defaults agree for 'referral.credited'. Nothing in this file sends
-- anything itself: producers write rows, the foundation dispatcher delivers.
-- ================================================================

-- ----------------------------------------------------------------
-- The inbox: a player reads their own notices and marks them read.
-- Rows are written only by the security definer functions below.
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX IF NOT EXISTS app_inbox_user ON app_inbox (user_id, created_at DESC);

ALTER TABLE app_inbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_inbox FROM PUBLIC, anon, authenticated;
GRANT SELECT ON app_inbox TO authenticated;
GRANT UPDATE (read_at) ON app_inbox TO authenticated;
DROP POLICY IF EXISTS app_inbox_select_own ON app_inbox;
CREATE POLICY app_inbox_select_own ON app_inbox
  FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS app_inbox_update_own ON app_inbox;
CREATE POLICY app_inbox_update_own ON app_inbox
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- My notices, newest first: { ok, entries: [{id, kind, title, body, data, created_at, read_at}] }.
CREATE OR REPLACE FUNCTION my_inbox(p_limit integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := auth.uid();
  entries jsonb;
BEGIN
  IF me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'Sign in first.'); END IF;
  SELECT coalesce(jsonb_agg(row_to_json(t) ORDER BY t.created_at DESC), '[]'::jsonb) INTO entries
  FROM (
    SELECT id, kind, title, body, data, created_at, read_at
    FROM app_inbox WHERE user_id = me
    ORDER BY created_at DESC
    LIMIT greatest(1, least(coalesce(p_limit, 30), 100))
  ) t;
  RETURN jsonb_build_object('ok', true, 'entries', entries);
END $$;

-- Mark one of my notices read: { ok } or { ok: false, error }.
CREATE OR REPLACE FUNCTION mark_inbox_read(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := auth.uid();
BEGIN
  IF me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'Sign in first.'); END IF;
  UPDATE app_inbox SET read_at = coalesce(read_at, now()) WHERE id = p_id AND user_id = me;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'That notice is not yours.'); END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ----------------------------------------------------------------
-- Friend challenges held by the server. The table itself is RPC
-- only: nobody reads or writes it directly.
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dx_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE,
  creator_user_id uuid NOT NULL,
  recipient_user_id uuid,
  seed integer NOT NULL CHECK (seed >= 1 AND seed <= 2147483646),
  n integer NOT NULL CHECK (n >= 5 AND n <= 40),
  card_ids text[],
  creator_result jsonb NOT NULL,
  recipient_result jsonb,
  completed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days',
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS dx_challenges_creator ON dx_challenges (creator_user_id, created_at DESC);

ALTER TABLE dx_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dx_challenges FROM PUBLIC, anon, authenticated;

-- Keep only the numbers and the name a result card may carry. Anything else a client sends
-- (an answer, a card list, free text) is dropped here, so a stored result can never become
-- a spoiler for the player who has not played yet.
CREATE OR REPLACE FUNCTION dx_clean_num(p jsonb, key text, cap integer) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN p ->> key ~ '^-?[0-9]{1,9}$'
    THEN least(greatest((p ->> key)::integer, 0), cap) ELSE 0 END;
$$;

CREATE OR REPLACE FUNCTION dx_clean_result(p jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'name', left(coalesce(p ->> 'name', ''), 30),
    'score', dx_clean_num(p, 'score', 10000000),
    'correct', dx_clean_num(p, 'correct', 100000),
    'wrong', dx_clean_num(p, 'wrong', 100000),
    'bestStreak', dx_clean_num(p, 'bestStreak', 100000)
  ) FROM (SELECT coalesce(p, '{}'::jsonb) AS p) s;
$$;

-- Create a challenge from a finished run: { ok, token, expires_at } or { ok: false, error }.
-- p_result is the creator's run summary (cleaned by dx_clean_result before it is stored).
-- p_recipient, when given, directs the challenge at one friend: they get a push row only if
-- they opted in to challenge notifications (an enabled 'challenge.received' preference row).
CREATE OR REPLACE FUNCTION create_challenge(p_seed integer, p_n integer, p_card_ids text[], p_result jsonb, p_recipient uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := auth.uid();
  tok text;
  new_id uuid;
  exp timestamptz;
BEGIN
  IF me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'Sign in first.'); END IF;
  IF pro_is_guest() THEN RETURN jsonb_build_object('ok', false, 'error', 'Create a free account first (Friends → Account), so the challenge is tied to you.'); END IF;
  IF p_seed IS NULL OR p_seed < 1 OR p_seed > 2147483646 THEN RETURN jsonb_build_object('ok', false, 'error', 'That challenge is not valid.'); END IF;
  IF p_n IS NULL OR p_n < 5 OR p_n > 40 THEN RETURN jsonb_build_object('ok', false, 'error', 'That challenge is not valid.'); END IF;
  IF p_card_ids IS NOT NULL THEN
    IF array_length(p_card_ids, 1) IS DISTINCT FROM p_n THEN RETURN jsonb_build_object('ok', false, 'error', 'That challenge is not valid.'); END IF;
    IF EXISTS (SELECT 1 FROM unnest(p_card_ids) c WHERE c !~ '^[A-Za-z0-9_-]{1,16}$') THEN RETURN jsonb_build_object('ok', false, 'error', 'That challenge is not valid.'); END IF;
  END IF;
  IF p_recipient IS NOT NULL AND p_recipient = me THEN RETURN jsonb_build_object('ok', false, 'error', 'You cannot challenge yourself.'); END IF;
  LOOP
    tok := substr(md5(random()::text || clock_timestamp()::text || txid_current()::text)
               || md5(random()::text || clock_timestamp()::text), 1, 40);
    BEGIN
      INSERT INTO dx_challenges (token, creator_user_id, recipient_user_id, seed, n, card_ids, creator_result)
      VALUES (tok, me, p_recipient, p_seed, p_n, p_card_ids, dx_clean_result(p_result))
      RETURNING id, expires_at INTO new_id, exp;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      -- a token collision: try another
    END;
  END LOOP;
  IF p_recipient IS NOT NULL AND EXISTS (
    SELECT 1 FROM notification_preferences
    WHERE user_id = p_recipient AND app_id = 'dxdash' AND category = 'challenge.received' AND enabled
  ) THEN
    INSERT INTO notification_outbox (app_id, recipient_user_id, category, title, body, data, dedupe_key, ttl_seconds)
    VALUES ('dxdash', p_recipient, 'challenge.received', 'Dx Dash challenge',
            'A friend challenged you to a run. Open the app to play the same cases and compare scores.',
            jsonb_build_object('route', '/dx?c=' || tok, 'challenge_token', tok),
            'dxdash:challenge:' || new_id, 86400)
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('ok', true, 'token', tok, 'expires_at', exp);
END $$;

-- Resolve a challenge link: { ok, seed, n, card_ids, from, expires_at } or { ok: false, error }.
-- This is the whole payload a link ever yields before the recipient plays: the seed and the
-- card ids (both already inside the app the recipient runs), the sender's first name only,
-- and no result and no answer of any kind. Callable signed out, so a link can be checked
-- before an account exists; playing it still needs the app.
CREATE OR REPLACE FUNCTION get_challenge(p_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  row dx_challenges;
BEGIN
  SELECT * INTO row FROM dx_challenges WHERE token = lower(coalesce(p_token, ''));
  IF NOT FOUND OR row.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'That challenge is not available any more.');
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'seed', row.seed,
    'n', row.n,
    'card_ids', to_jsonb(row.card_ids),
    'from', coalesce(row.creator_result ->> 'name', ''),
    'expires_at', row.expires_at,
    'completed', row.completed_at IS NOT NULL
  );
END $$;

-- Finish a challenge someone sent you: stores your cleaned result and returns the side by
-- side comparison. This is the only function that hands out the creator's result, and only
-- to the player who just played the same cases. { ok, creator, recipient, from }.
CREATE OR REPLACE FUNCTION complete_challenge(p_token text, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := auth.uid();
  row dx_challenges;
  mine jsonb := dx_clean_result(p_result);
BEGIN
  IF me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'Sign in first.'); END IF;
  SELECT * INTO row FROM dx_challenges WHERE token = lower(coalesce(p_token, ''));
  IF NOT FOUND OR row.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'That challenge is not available any more.');
  END IF;
  IF row.creator_user_id = me THEN RETURN jsonb_build_object('ok', false, 'error', 'That is your own challenge. Send it to a friend instead.'); END IF;
  IF row.recipient_user_id IS NOT NULL AND row.recipient_user_id <> me THEN
    RETURN jsonb_build_object('ok', false, 'error', 'That challenge was sent to someone else.');
  END IF;
  IF row.completed_at IS NOT NULL THEN
    IF row.completed_by = me THEN
      RETURN jsonb_build_object('ok', true, 'creator', row.creator_result, 'recipient', row.recipient_result,
                                'from', coalesce(row.creator_result ->> 'name', ''));
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'That challenge has already been played.');
  END IF;
  UPDATE dx_challenges SET recipient_result = mine, completed_by = me, completed_at = now() WHERE id = row.id;
  RETURN jsonb_build_object('ok', true, 'creator', row.creator_result, 'recipient', mine,
                            'from', coalesce(row.creator_result ->> 'name', ''));
END $$;

-- ----------------------------------------------------------------
-- claim_referral, replaced: the exact body of database/referral.sql
-- plus the push and share writes on success. The credit always lands
-- in the app inbox for BOTH sides. The referrer also gets a push row
-- when (and only when) they opted in to the Rewards category.
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION claim_referral(p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := auth.uid();
  norm text := regexp_replace(lower(coalesce(p_code, '')), '[^0-9a-f]', '', 'g');
  owner uuid;
  h timestamptz := date_trunc('hour', now());
  tries integer;
  new_until timestamptz;
  owner_until timestamptz;
BEGIN
  IF me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'Sign in first.'); END IF;
  IF pro_is_guest() THEN RETURN jsonb_build_object('ok', false, 'error', 'Create a free account first (Friends → Account), so the reward is tied to you.'); END IF;
  INSERT INTO pro_attempts (user_id, hour, n) VALUES (me, h, 0) ON CONFLICT DO NOTHING;
  SELECT n INTO tries FROM pro_attempts WHERE user_id = me AND hour = h;
  IF tries >= 10 THEN RETURN jsonb_build_object('ok', false, 'error', 'Too many tries. Please wait an hour.'); END IF;
  SELECT user_id INTO owner FROM referral_codes WHERE code = norm;
  IF NOT FOUND THEN
    UPDATE pro_attempts SET n = n + 1 WHERE user_id = me AND hour = h;
    RETURN jsonb_build_object('ok', false, 'error', 'That code is not valid.');
  END IF;
  IF owner = me THEN
    UPDATE pro_attempts SET n = n + 1 WHERE user_id = me AND hour = h;
    RETURN jsonb_build_object('ok', false, 'error', 'That is your own code. Send it to a friend instead.');
  END IF;
  IF EXISTS (SELECT 1 FROM referrals WHERE referred_user_id = me) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'You have already joined through a friend.');
  END IF;
  BEGIN
    INSERT INTO referrals (referred_user_id, referrer_user_id, code) VALUES (me, owner, norm);
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'You have already joined through a friend.');
  END;
  owner_until := pro_grant(owner, 30, 'pro', 'referral', false);
  new_until := pro_grant(me, 30, 'pro', 'referral', false);
  -- The inbox entries: always, for both sides, whatever the push settings say.
  INSERT INTO app_inbox (user_id, kind, title, body, data) VALUES
    (owner, 'referral.credited', 'A friend joined through your link',
     'You each got 30 days of Pro.', jsonb_build_object('days', 30, 'until', owner_until)),
    (me, 'referral.credited', 'Welcome aboard',
     'You and your friend each got 30 days of Pro.', jsonb_build_object('days', 30, 'until', new_until));
  -- The push row: only for a referrer who opted in to Rewards (off by default, plan ruling 2).
  IF EXISTS (SELECT 1 FROM notification_preferences
             WHERE user_id = owner AND app_id = 'dxdash' AND category = 'referral.credited' AND enabled) THEN
    INSERT INTO notification_outbox (app_id, recipient_user_id, category, title, body, data, dedupe_key, ttl_seconds)
    VALUES ('dxdash', owner, 'referral.credited', 'Dx Dash',
            'Good news: a friend joined through your link, and your Pro reward is in.',
            jsonb_build_object('route', '/dx'),
            'dxdash:referral:' || me, 86400)
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('ok', true, 'days', 30, 'until', new_until);
END $$;

-- Forget a member's push and share records when their account is deleted. This replaces the
-- referral.sql version of pro_forget_user with the exact same body plus the two tables here.
-- (The foundation tables key off auth.users with delete cascades and need no line here.)
CREATE OR REPLACE FUNCTION pro_forget_user(p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM pro_entitlements WHERE user_id = p_user;
  DELETE FROM pro_items WHERE user_id = p_user;
  DELETE FROM pro_library WHERE user_id = p_user;
  DELETE FROM pro_trials WHERE user_id = p_user;
  DELETE FROM pro_redemptions WHERE user_id = p_user;
  DELETE FROM pro_attempts WHERE user_id = p_user;
  DELETE FROM pro_stripe_customers WHERE user_id = p_user;
  DELETE FROM apple_tokens WHERE user_id = p_user;
  DELETE FROM pro_store_purchases WHERE user_id = p_user;
  DELETE FROM referral_codes WHERE user_id = p_user;
  DELETE FROM referrals WHERE referred_user_id = p_user OR referrer_user_id = p_user;
  DELETE FROM app_inbox WHERE user_id = p_user;
  DELETE FROM dx_challenges WHERE creator_user_id = p_user OR recipient_user_id = p_user;
END $$;

REVOKE ALL ON FUNCTION my_inbox(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION mark_inbox_read(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION create_challenge(integer, integer, text[], jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION get_challenge(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION complete_challenge(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION dx_clean_result(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION dx_clean_num(jsonb, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION claim_referral(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pro_forget_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION my_inbox(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION mark_inbox_read(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION create_challenge(integer, integer, text[], jsonb, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION get_challenge(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION complete_challenge(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION claim_referral(text) TO authenticated;
