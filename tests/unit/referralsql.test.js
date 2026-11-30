// @vitest-environment node
//
// Dx Dash referrals backend: invite a friend, both get a month of Pro. The app can only ask for its own code
// and claim someone else's; it cannot read the tables or grant itself anything.

import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const R = '11111111-1111-4111-8111-111111111111';   // the referrer
const F = '22222222-2222-4222-8222-222222222222';   // the friend who joins
const R2 = '33333333-3333-4333-8333-333333333333';  // a second referrer
const F2 = '44444444-4444-4444-8444-444444444444';  // a second friend
const G = '55555555-5555-4555-8555-555555555555';   // a guest
const L = '66666666-6666-4666-8666-666666666666';   // the code guesser
let db;
let rCode;

async function as(user, fn) {
  await db.exec(`SET app.uid = '${user || ''}'; SET ROLE authenticated;`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); }
}
const one = async (user, sql, params) => (await as(user, () => db.query(sql, params))).rows[0];
const rejects = async (user, sql, params) => { try { await as(user, () => db.query(sql, params)); return false; } catch (e) { return true; } };
const guest = async (user, sql) => { await db.exec("SET app.anon = 'true'"); try { return await one(user, sql); } finally { await db.exec("SET app.anon = 'false'"); } };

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
  await db.exec(readFileSync('database/pro.sql', 'utf8'));
  for (let i = 0; i < 2; i++) await db.exec(readFileSync('database/referral.sql', 'utf8')); // safe to run twice
}, 60000);

describe('Dx Dash referrals backend', () => {
  it('the app cannot read the tables or the owner view', async () => {
    expect(await rejects(R, 'SELECT * FROM referral_codes')).toBe(true);
    expect(await rejects(R, 'SELECT * FROM referrals')).toBe(true);
    expect(await rejects(R, 'SELECT * FROM referral_v_list')).toBe(true);
    expect(await rejects(R, "INSERT INTO referral_codes (user_id, code) VALUES ('" + R + "', 'abcdef012345')")).toBe(true);
  });

  it('a code is made on first ask, is 12 hex characters, and never changes; it differs between accounts', async () => {
    expect((await one(null, 'SELECT my_referral() AS r')).r.ok).toBe(false);
    const first = (await one(R, 'SELECT my_referral() AS r')).r;
    expect(first).toMatchObject({ ok: true, joined: 0, earned_days: 0 });
    expect(first.code).toMatch(/^[0-9a-f]{12}$/);
    rCode = first.code;
    expect((await one(R, 'SELECT my_referral() AS r')).r.code).toBe(rCode); // stable per account
    const other = (await one(F, 'SELECT my_referral() AS r')).r;
    expect(other.code).toMatch(/^[0-9a-f]{12}$/);
    expect(other.code).not.toBe(rCode);
  });

  it('a guest gets no code and cannot claim', async () => {
    expect((await guest(G, 'SELECT my_referral() AS r')).r.error).toMatch(/Create a free account/);
    expect((await guest(G, "SELECT claim_referral('" + rCode + "') AS r")).r.error).toMatch(/Create a free account/);
  });

  it('a claim grants BOTH sides a month of Pro, from source referral', async () => {
    const res = (await one(F, "SELECT claim_referral('  " + rCode.toUpperCase() + " ') AS r")).r; // typed messily: cleaned like the app cleans it
    expect(res.ok).toBe(true);
    expect(res.days).toBe(30);
    const days = (new Date(res.until).getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);
    for (const u of [R, F]) {
      expect((await one(u, 'SELECT get_my_pro() AS r')).r).toMatchObject({ active: true, source: 'referral' });
      const row = (await db.query('SELECT source FROM pro_entitlements WHERE user_id = $1', [u])).rows[0];
      expect(row.source).toBe('referral');
    }
    // and the referrer can see it: one joined, 30 days earned
    expect((await one(R, 'SELECT my_referral() AS r')).r).toMatchObject({ ok: true, joined: 1, earned_days: 30 });
    const list = (await db.query('SELECT * FROM referral_v_list')).rows;
    expect(list).toEqual([expect.objectContaining({ code: rCode, referrer: R, referred: F })]);
  });

  it('your own code is refused, and nobody is granted twice for it', async () => {
    const before = (await one(R, 'SELECT get_my_pro() AS r')).r.until;
    expect((await one(R, "SELECT claim_referral('" + rCode + "') AS r")).r.error).toMatch(/your own code/);
    expect((await one(R, 'SELECT get_my_pro() AS r')).r.until).toBe(before);
  });

  it('a referred account cannot claim again, even through a different referrer', async () => {
    const r2Code = (await one(R2, 'SELECT my_referral() AS r')).r.code;
    expect((await one(F, "SELECT claim_referral('" + r2Code + "') AS r")).r.error).toMatch(/already joined/);
    expect((await one(R2, 'SELECT get_my_pro() AS r')).r.active).toBe(false); // the second referrer got nothing
  });

  it('an unknown code is refused and grants nothing', async () => {
    expect((await one(F2, "SELECT claim_referral('0123456789ab') AS r")).r.error).toMatch(/not valid/);
    expect((await one(F2, "SELECT claim_referral('not-a-code') AS r")).r.error).toMatch(/not valid/);
    expect((await one(F2, 'SELECT get_my_pro() AS r')).r.active).toBe(false);
    expect((await one(null, "SELECT claim_referral('" + rCode + "') AS r")).r.ok).toBe(false);
  });

  it('stops guessing after ten failed claims, even for a real code', async () => {
    for (let i = 1; i <= 10; i++) {
      const code = '00000000000' + i.toString(16); // valid shape, nobody's code
      expect((await one(L, "SELECT claim_referral('" + code + "') AS r")).r.error).toMatch(/not valid/);
    }
    const r2Code = (await one(R2, 'SELECT my_referral() AS r')).r.code;
    expect((await one(L, "SELECT claim_referral('" + r2Code + "') AS r")).r.error).toMatch(/Too many tries/);
    expect((await one(L, 'SELECT get_my_pro() AS r')).r.active).toBe(false);
  });

  it('forgetting a member removes their code and both sides of their referrals', async () => {
    await db.query('SELECT pro_forget_user($1)', [R]);
    expect((await db.query('SELECT * FROM referral_codes WHERE user_id = $1', [R])).rows).toEqual([]);
    expect((await db.query('SELECT * FROM referrals WHERE referrer_user_id = $1 OR referred_user_id = $1', [R])).rows).toEqual([]);
    // the friend's own code and Pro are untouched
    expect((await one(F, 'SELECT my_referral() AS r')).r.ok).toBe(true);
    expect((await one(F, 'SELECT get_my_pro() AS r')).r.active).toBe(true);
  });
});
