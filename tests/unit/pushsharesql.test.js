// @vitest-environment node
//
// Dx Dash push and share backend (database/pushshare.sql): the inbox, the server held
// challenges, and the referral redemption writes. The foundation tables
// (notification_preferences, notification_outbox) are owned by the push and share
// foundation migration on the shared project; they are stubbed here with the same
// shape so this repo's suite can run on its own, the way referralsql.test.js stubs
// nothing it does not own.

import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const R = '11111111-1111-4111-8111-111111111111';   // referrer, Rewards off (the default)
const F = '22222222-2222-4222-8222-222222222222';   // friend who joins through R
const R2 = '33333333-3333-4333-8333-333333333333';  // referrer, Rewards on
const F2 = '44444444-4444-4444-8444-444444444444';  // friend who joins through R2
const C = '77777777-7777-4777-8777-777777777777';   // challenge creator
const P = '88888888-8888-4888-8888-888888888888';   // challenge recipient, notifications off
const P2 = '99999999-9999-4999-8999-999999999999';  // challenge recipient, notifications on
const G = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';   // a guest
let db;
let challengeToken;
let directedToken;

async function as(user, fn) {
  await db.exec(`SET app.uid = '${user || ''}'; SET ROLE authenticated;`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); }
}
async function asAnon(fn) {
  await db.exec(`SET app.uid = ''; SET ROLE anon;`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); }
}
const one = async (user, sql, params) => (await as(user, () => db.query(sql, params))).rows[0];
const oneAnon = async (sql, params) => (await asAnon(() => db.query(sql, params))).rows[0];
const rejects = async (user, sql, params) => { try { await as(user, () => db.query(sql, params)); return false; } catch (e) { return true; } };
const guest = async (user, sql) => { await db.exec("SET app.anon = 'true'"); try { return await one(user, sql); } finally { await db.exec("SET app.anon = 'false'"); } };
const root = async (sql, params) => (await db.query(sql, params)).rows[0];
const rootAll = async (sql, params) => (await db.query(sql, params)).rows;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE SCHEMA auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.uid', true), '')::uuid $$;
    CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('is_anonymous', coalesce(nullif(current_setting('app.anon', true), ''), 'false')::boolean) $$;
    CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN;
    GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
    GRANT EXECUTE ON FUNCTION auth.uid(), auth.jwt() TO authenticated, anon;
  `);
  // The foundation tables, stubbed with the live shape (foundation migration, section 1.2 and 1.3).
  await db.exec(`
    CREATE TABLE public.notification_preferences (
      user_id uuid NOT NULL, app_id text NOT NULL, category text NOT NULL,
      enabled boolean NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, app_id, category)
    );
    CREATE TABLE public.notification_outbox (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      app_id text NOT NULL, recipient_user_id uuid NOT NULL, category text NOT NULL,
      title text NOT NULL, body text NOT NULL, data jsonb NOT NULL DEFAULT '{}'::jsonb,
      collapse_key text, ttl_seconds integer NOT NULL DEFAULT 3600 CHECK (ttl_seconds > 0),
      dedupe_key text NOT NULL UNIQUE,
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'expired', 'suppressed')),
      attempts integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz, sent_at timestamptz
    );
    CREATE OR REPLACE FUNCTION public.notification_outbox_fill_expiry() RETURNS trigger
    LANGUAGE plpgsql SET search_path = '' AS $$
    BEGIN
      IF NEW.expires_at IS NULL THEN NEW.expires_at := NEW.created_at + make_interval(secs => NEW.ttl_seconds); END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER notification_outbox_fill_expiry BEFORE INSERT ON public.notification_outbox
      FOR EACH ROW EXECUTE FUNCTION public.notification_outbox_fill_expiry();
  `);
  await db.exec(readFileSync('database/pro.sql', 'utf8'));
  await db.exec(readFileSync('database/referral.sql', 'utf8'));
  for (let i = 0; i < 2; i++) await db.exec(readFileSync('database/pushshare.sql', 'utf8')); // safe to run twice
  // R2 opted in to Rewards; P2 opted in to challenge notifications. (Written as the
  // owner here; in the app the player writes their own row under RLS.)
  await db.exec(`
    INSERT INTO notification_preferences (user_id, app_id, category, enabled) VALUES
      ('${R2}', 'dxdash', 'referral.credited', true),
      ('${P2}', 'dxdash', 'challenge.received', true);
  `);
}, 60000);

describe('the tables stay locked down', () => {
  it('the app cannot read challenges directly, nor write inbox rows directly', async () => {
    expect(await rejects(C, 'SELECT * FROM dx_challenges')).toBe(true);
    expect(await rejects(F, "INSERT INTO app_inbox (user_id, kind, title, body) VALUES ('" + F + "', 'x', 'x', 'x')")).toBe(true);
    expect(await rejects(F, "INSERT INTO dx_challenges (token, creator_user_id, seed, n, creator_result) VALUES ('abc', '" + F + "', 1, 15, '{}')")).toBe(true);
  });
});

describe('a referral redemption', () => {
  it('with Rewards off (the default): the inbox entries land for both sides, and no push row is written', async () => {
    const code = (await one(R, 'SELECT my_referral() AS r')).r.code;
    const claim = (await one(F, 'SELECT claim_referral($1) AS r', [code])).r;
    expect(claim.ok).toBe(true);
    const inboxR = await rootAll('SELECT * FROM app_inbox WHERE user_id = $1', [R]);
    const inboxF = await rootAll('SELECT * FROM app_inbox WHERE user_id = $1', [F]);
    expect(inboxR).toHaveLength(1);
    expect(inboxR[0].kind).toBe('referral.credited');
    expect(inboxF).toHaveLength(1);
    const outbox = await rootAll('SELECT * FROM notification_outbox WHERE recipient_user_id = $1', [R]);
    expect(outbox).toHaveLength(0); // no delivered event at this layer while the category is off
  });

  it('with Rewards on: exactly one push row, generic on the lock screen, plus the inbox entries', async () => {
    const code = (await one(R2, 'SELECT my_referral() AS r')).r.code;
    const claim = (await one(F2, 'SELECT claim_referral($1) AS r', [code])).r;
    expect(claim.ok).toBe(true);
    const outbox = await rootAll('SELECT * FROM notification_outbox WHERE recipient_user_id = $1', [R2]);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].app_id).toBe('dxdash');
    expect(outbox[0].category).toBe('referral.credited');
    expect(outbox[0].dedupe_key).toBe('dxdash:referral:' + F2);
    expect(outbox[0].status).toBe('pending');
    expect(outbox[0].body).not.toContain(code);
    expect(outbox[0].body).not.toContain('30 days of Pro until');
    expect((await rootAll('SELECT * FROM app_inbox WHERE user_id = $1', [R2]))).toHaveLength(1);
    // A second claim is refused by the referral rules and writes nothing more.
    const again = (await one(F2, 'SELECT claim_referral($1) AS r', [code])).r;
    expect(again.ok).toBe(false);
    expect(await rootAll('SELECT * FROM notification_outbox WHERE recipient_user_id = $1', [R2])).toHaveLength(1);
  });

  it('a player reads only their own inbox rows directly', async () => {
    const mine = await as(F, () => db.query('SELECT * FROM app_inbox'));
    expect(mine.rows.length).toBeGreaterThan(0);
    expect(mine.rows.every((r) => r.user_id === F)).toBe(true);
  });

  it('the inbox marks read, and only for its owner', async () => {
    const entries = (await one(F, 'SELECT my_inbox() AS r')).r.entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].read_at).toBe(null);
    expect((await one(F, 'SELECT mark_inbox_read($1) AS r', [entries[0].id])).r.ok).toBe(true);
    const after = (await one(F, 'SELECT my_inbox() AS r')).r.entries;
    expect(after[0].read_at).not.toBe(null);
    const others = (await one(R, 'SELECT my_inbox() AS r')).r.entries;
    expect((await one(F, 'SELECT mark_inbox_read($1) AS r', [others[0].id])).r.ok).toBe(false);
  });
});

describe('server held challenges', () => {
  it('creation validates the seed, the count, and the card ids, and refuses guests', async () => {
    const bad = async (args) => (await one(C, 'SELECT create_challenge($1, $2, $3, $4) AS r', args)).r.ok;
    expect(await bad([0, 15, null, '{}'])).toBe(false);
    expect(await bad([42, 3, null, '{}'])).toBe(false); // n below the 5 floor
    expect(await bad([42, 15, ['a', 'b'], '{}'])).toBe(false); // ids must match n
    expect(await bad([42, 15, ['ok1', 'bad id!'], '{}'])).toBe(false);
    expect((await guest(G, 'SELECT create_challenge(42, 15, NULL, \'{}\'::jsonb) AS r')).r.ok).toBe(false);
  });

  it('the stored result is whitelisted: junk a client sends never reaches the record', async () => {
    const made = (await one(C, 'SELECT create_challenge($1, $2, $3, $4) AS r',
      [42, 3, ['fx001', 'fx002', 'fx003'],
       JSON.stringify({ name: 'Tester', score: 1490, correct: 2, wrong: 1, bestStreak: 2, ans: 'Fixture Diagnosis Alpha', note: 'Fixture secret' })])).r;
    // n must be 5..40 for a real challenge; use a valid one for the record checks
    expect(made.ok).toBe(false); // n = 3 is out of range, so nothing was stored
    const real = (await one(C, 'SELECT create_challenge($1, $2, $3, $4) AS r',
      [42, 5, ['fx001', 'fx002', 'fx003', 'fx004', 'fx005'],
       JSON.stringify({ name: 'Tester', score: 1490, correct: 2, wrong: 1, bestStreak: 2, ans: 'Fixture Diagnosis Alpha', note: 'Fixture secret' })])).r;
    expect(real.ok).toBe(true);
    challengeToken = real.token;
    expect(challengeToken).toMatch(/^[0-9a-f]{40}$/);
    const stored = await root('SELECT creator_result::text AS t FROM dx_challenges WHERE token = $1', [challengeToken]);
    expect(stored.t).not.toContain('Fixture');
    expect(JSON.parse(stored.t)).toEqual({ name: 'Tester', score: 1490, correct: 2, wrong: 1, bestStreak: 2 });
  });

  it('resolving a link yields the seed and ids only: no result, no score, no answer', async () => {
    const got = (await one(P, 'SELECT get_challenge($1) AS r', [challengeToken])).r;
    expect(got.ok).toBe(true);
    expect(got.seed).toBe(42);
    expect(got.n).toBe(5);
    expect(got.card_ids).toEqual(['fx001', 'fx002', 'fx003', 'fx004', 'fx005']);
    expect(got.from).toBe('Tester');
    expect(got).not.toHaveProperty('creator_result');
    expect(JSON.stringify(got)).not.toContain('1490');
    expect(JSON.stringify(got)).not.toContain('Fixture');
    // Signed out, the same payload is all a link ever yields.
    const anon = (await oneAnon('SELECT get_challenge($1) AS r', [challengeToken])).r;
    expect(anon.ok).toBe(true);
    expect(JSON.stringify(anon)).not.toContain('1490');
  });

  it('an undirected challenge writes no push row; a directed one writes a row only for an opted in friend', async () => {
    expect(await rootAll('SELECT * FROM notification_outbox WHERE category = $1', ['challenge.received'])).toHaveLength(0);
    const quiet = (await one(C, 'SELECT create_challenge($1, $2, $3, $4, $5) AS r',
      [7, 5, null, JSON.stringify({ name: 'Tester', score: 10 }), P])).r;
    expect(quiet.ok).toBe(true);
    expect(await rootAll('SELECT * FROM notification_outbox WHERE recipient_user_id = $1', [P])).toHaveLength(0);
    const loud = (await one(C, 'SELECT create_challenge($1, $2, $3, $4, $5) AS r',
      [7, 5, null, JSON.stringify({ name: 'Tester', score: 10 }), P2])).r;
    expect(loud.ok).toBe(true);
    directedToken = loud.token;
    const rows = await rootAll('SELECT * FROM notification_outbox WHERE recipient_user_id = $1', [P2]);
    expect(rows).toHaveLength(1);
    expect(rows[0].category).toBe('challenge.received');
    expect(rows[0].data.route).toBe('/dx?c=' + directedToken);
    expect(rows[0].body).not.toContain('Tester');
  });

  it('the directed recipient can finish it; anyone else is refused', async () => {
    const wrong = (await one(P, 'SELECT complete_challenge($1, $2) AS r',
      [directedToken, JSON.stringify({ name: 'Wrong', score: 1 })])).r;
    expect(wrong.ok).toBe(false);
    const done = (await one(P2, 'SELECT complete_challenge($1, $2) AS r',
      [directedToken, JSON.stringify({ name: 'Pal', score: 1600, correct: 3, wrong: 0, bestStreak: 3 })])).r;
    expect(done.ok).toBe(true);
  });

  it('completion reveals the creator result for the side by side, once, to the player', async () => {
    const own = (await one(C, 'SELECT complete_challenge($1, $2) AS r',
      [challengeToken, JSON.stringify({ name: 'Tester', score: 1 })])).r;
    expect(own.ok).toBe(false); // never your own challenge
    const done = (await one(P, 'SELECT complete_challenge($1, $2) AS r',
      [challengeToken, JSON.stringify({ name: 'Pal', score: 1600, correct: 3, wrong: 0, bestStreak: 3, ans: 'Fixture Diagnosis Alpha' })])).r;
    expect(done.ok).toBe(true);
    expect(done.creator).toEqual({ name: 'Tester', score: 1490, correct: 2, wrong: 1, bestStreak: 2 });
    expect(done.recipient).toEqual({ name: 'Pal', score: 1600, correct: 3, wrong: 0, bestStreak: 3 });
    expect(JSON.stringify(done.recipient)).not.toContain('Fixture');
    // The same player asking again gets the same comparison; a third player is refused.
    const again = (await one(P, 'SELECT complete_challenge($1, $2) AS r',
      [challengeToken, JSON.stringify({ name: 'Pal', score: 1 })])).r;
    expect(again.ok).toBe(true);
    expect(again.creator.score).toBe(1490);
    const third = (await one(F, 'SELECT complete_challenge($1, $2) AS r',
      [challengeToken, JSON.stringify({ name: 'Third', score: 1 })])).r;
    expect(third.ok).toBe(false);
  });

  it('an expired challenge resolves and completes to nothing', async () => {
    await root("INSERT INTO dx_challenges (token, creator_user_id, seed, n, creator_result, expires_at) VALUES ('eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', $1, 5, 5, '{}'::jsonb, now() - interval '1 day')", [C]);
    expect((await one(P, "SELECT get_challenge('eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee') AS r")).r.ok).toBe(false);
    expect((await one(P, "SELECT complete_challenge('eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', '{}'::jsonb) AS r")).r.ok).toBe(false);
  });
});
