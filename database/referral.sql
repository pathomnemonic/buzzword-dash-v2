-- ================================================================
-- Dx Dash referrals: invite a friend, and you both get a month of Pro. Safe to run again.
--
-- Run AFTER database/pro.sql (it uses pro_entitlements, pro_grant, pro_attempts and pro_is_guest from there).
--
-- Every player with an account has a referral code: 12 lower-case hex characters, made the first time they ask
-- (my_referral). Share links carry it as ?r=<code> — that shape is deliberate: it passes through the share-link
-- cleaning in js/analytics/attribution.js unchanged, and its length sets it apart from the 10 hex character
-- install hash analytics used before (an install hash is not a referral code and earns nothing).
--
-- When a new player signs up through a link and their account claims the code (claim_referral, by hand or
-- automatically from their first touch), BOTH sides get 30 days of Pro through pro_grant (source 'referral').
-- A player can be the referred side only once, ever; there is no limit on how many friends a referrer can bring.
-- The app can only ask for its own code and claim someone else's; it cannot read the tables or grant anything.
-- ================================================================

CREATE TABLE IF NOT EXISTS referral_codes (
  user_id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[0-9a-f]{12}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS referrals (
  referred_user_id uuid PRIMARY KEY,
  referrer_user_id uuid NOT NULL,
  code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS referrals_referrer ON referrals (referrer_user_id);

ALTER TABLE referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE referrals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON referral_codes, referrals FROM PUBLIC, anon, authenticated;

-- My referral code and how it is doing: { ok, code, joined, earned_days } or { ok: false, error }.
-- The code is made on the first call and never changes. joined: friends who joined through me;
-- earned_days: 30 for each of them (the month we both got when they joined).
CREATE OR REPLACE FUNCTION my_referral() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := auth.uid();
  my_code text;
  n integer;
BEGIN
  IF me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'Sign in first.'); END IF;
  -- a referral belongs to one real account (an email and a password), never to a guest, so it cannot be passed around
  IF pro_is_guest() THEN RETURN jsonb_build_object('ok', false, 'error', 'Create a free account first (Friends → Account), so your code is tied to you.'); END IF;
  SELECT code INTO my_code FROM referral_codes WHERE user_id = me;
  IF NOT FOUND THEN
    -- 12 hex characters from a hash of random noise, the clock and this transaction; retry if it is already taken
    LOOP
      my_code := substr(md5(random()::text || clock_timestamp()::text || txid_current()::text), 1, 12);
      BEGIN
        INSERT INTO referral_codes (user_id, code) VALUES (me, my_code);
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        -- either my own row appeared (a race: read it back) or the code is someone else's (try another)
        SELECT code INTO my_code FROM referral_codes WHERE user_id = me;
        IF FOUND THEN EXIT; END IF;
      END;
    END LOOP;
  END IF;
  SELECT count(*) INTO n FROM referrals WHERE referrer_user_id = me;
  RETURN jsonb_build_object('ok', true, 'code', my_code, 'joined', n, 'earned_days', 30 * n);
END $$;

-- Join through a friend's code: { ok, days: 30, until } or { ok: false, error }. On success the friend and I
-- each get 30 days of Pro. Ten wrong guesses an hour is the limit (the same pro_attempts table codes use).
CREATE OR REPLACE FUNCTION claim_referral(p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := auth.uid();
  norm text := regexp_replace(lower(coalesce(p_code, '')), '[^0-9a-f]', '', 'g');
  owner uuid;
  h timestamptz := date_trunc('hour', now());
  tries integer;
  new_until timestamptz;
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
  PERFORM pro_grant(owner, 30, 'pro', 'referral', false);
  new_until := pro_grant(me, 30, 'pro', 'referral', false);
  RETURN jsonb_build_object('ok', true, 'days', 30, 'until', new_until);
END $$;

-- Forget a member's referral records when their account is deleted. This replaces the pro.sql version with the
-- exact same body plus the two referral tables (service role / the delete function only, as before).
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
END $$;

-- Owner view: every referral that landed, newest first
CREATE OR REPLACE VIEW referral_v_list AS
SELECT r.code, r.referrer_user_id AS referrer, r.referred_user_id AS referred, r.created_at
FROM referrals r ORDER BY r.created_at DESC;

REVOKE ALL ON referral_v_list FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION my_referral() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION claim_referral(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pro_forget_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION my_referral() TO authenticated;
GRANT EXECUTE ON FUNCTION claim_referral(text) TO authenticated;
