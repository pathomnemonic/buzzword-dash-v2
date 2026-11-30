// @vitest-environment node
//
// Referral client helpers (js/referral.js): code shapes, share links, and the one-time first-touch claim.

import { describe, it, expect, vi } from 'vitest';
import { normalizeReferralCode, isReferralCode, shareRefFor, fetchMyReferral, claimReferral, claimFromFirstTouch, setReferralCode, getShareRef } from '../../js/referral.js';
import { refCodeFor } from '../../js/analytics/attribution.js';

const CODE = 'abcdef012345';
const OTHER = '0123456789ab';

function fakeStore() {
  var data = {};
  return { getItem: function (k) { return k in data ? data[k] : null; }, setItem: function (k, v) { data[k] = String(v); }, data: data };
}

describe('referral codes', () => {
  it('normalize keeps only lower-case hex', () => {
    expect(normalizeReferralCode('  ABCDEF-012345 ')).toBe(CODE);
    expect(normalizeReferralCode('zz' + CODE + '!!')).toBe(CODE);
    expect(normalizeReferralCode(null)).toBe('');
    expect(normalizeReferralCode(123)).toBe('123');
  });

  it('isReferralCode wants exactly 12 lower-case hex characters', () => {
    expect(isReferralCode(CODE)).toBe(true);
    expect(isReferralCode(CODE.toUpperCase())).toBe(false);
    expect(isReferralCode(CODE.slice(0, 10))).toBe(false); // an install hash is 10: not a referral code
    expect(isReferralCode(CODE + 'ff')).toBe(false);
    expect(isReferralCode('ghijkl012345')).toBe(false);
    expect(isReferralCode(null)).toBe(false);
    expect(isReferralCode(123456789012)).toBe(false);
  });

  it('shareRefFor prefers the referral code and falls back to the install hash', () => {
    expect(shareRefFor(CODE, 'install-1')).toBe(CODE);
    expect(shareRefFor(null, 'install-1')).toBe(refCodeFor('install-1'));
    expect(shareRefFor('not-a-code', 'install-1')).toBe(refCodeFor('install-1'));
    expect(shareRefFor(refCodeFor('install-1'), 'install-1')).toBe(refCodeFor('install-1')); // a 10-char hash is not upgraded
    expect(refCodeFor('install-1')).toHaveLength(10);
  });

  it('the cached code drives getShareRef for share links', () => {
    setReferralCode(CODE);
    expect(getShareRef('install-1')).toBe(CODE);
    setReferralCode('junk');
    expect(getShareRef('install-1')).toBe(refCodeFor('install-1'));
    setReferralCode(null);
  });
});

describe('fetchMyReferral', () => {
  it('returns code, joined and earned days, and caches the code', async () => {
    const rpc = vi.fn(async () => ({ ok: true, code: CODE, joined: 2, earned_days: 60 }));
    await expect(fetchMyReferral(rpc)).resolves.toEqual({ code: CODE, joined: 2, earnedDays: 60 });
    expect(rpc).toHaveBeenCalledWith('my_referral', {});
    expect(getShareRef('install-1')).toBe(CODE);
    setReferralCode(null);
  });

  it('unwraps a leaderboard._rpc answer', async () => {
    const rpc = async () => ({ success: true, data: { ok: true, code: OTHER, joined: 0, earned_days: 0 }, error: null });
    await expect(fetchMyReferral(rpc)).resolves.toEqual({ code: OTHER, joined: 0, earnedDays: 0 });
    setReferralCode(null);
  });

  it('is null on any failure: signed out, a guest, a bad answer, offline', async () => {
    await expect(fetchMyReferral(async () => ({ ok: false, error: 'Sign in first.' }))).resolves.toBeNull();
    await expect(fetchMyReferral(async () => ({ success: false, data: null, error: 'nope' }))).resolves.toBeNull();
    await expect(fetchMyReferral(async () => ({ ok: true, code: 'short' }))).resolves.toBeNull();
    await expect(fetchMyReferral(async () => { throw new Error('offline'); })).resolves.toBeNull();
    await expect(fetchMyReferral(null)).resolves.toBeNull();
  });
});

describe('claimReferral', () => {
  it('normalizes and calls the rpc', async () => {
    const rpc = vi.fn(async () => ({ ok: true, days: 30, until: '2030-01-01T00:00:00Z' }));
    await expect(claimReferral(rpc, ' ABCDEF-012345 ')).resolves.toMatchObject({ ok: true, days: 30 });
    expect(rpc).toHaveBeenCalledWith('claim_referral', { p_code: CODE });
  });

  it('never calls the rpc for a code that cannot be one', async () => {
    const rpc = vi.fn(async () => ({ ok: true }));
    await expect(claimReferral(rpc, refCodeFor('install-1'))).resolves.toMatchObject({ ok: false }); // an install hash
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('claimFromFirstTouch', () => {
  it('claims once, notes the outcome, and does not claim again', async () => {
    const rpc = vi.fn(async () => ({ ok: true, days: 30, until: '2030-01-01T00:00:00Z' }));
    const store = fakeStore();
    const touch = { share_ref: CODE };
    await expect(claimFromFirstTouch(rpc, touch, store)).resolves.toMatchObject({ ok: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(JSON.parse(store.data.dx_referral_claimed)).toMatchObject({ code: CODE, ok: true });
    await expect(claimFromFirstTouch(rpc, touch, store)).resolves.toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('notes a refused claim too, so a bad code is not retried every boot', async () => {
    const rpc = vi.fn(async () => ({ ok: false, error: 'That code is not valid.' }));
    const store = fakeStore();
    await expect(claimFromFirstTouch(rpc, { share_ref: OTHER }, store)).resolves.toMatchObject({ ok: false });
    await expect(claimFromFirstTouch(rpc, { share_ref: OTHER }, store)).resolves.toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('does nothing for an install hash or no touch at all', async () => {
    const rpc = vi.fn(async () => ({ ok: true }));
    const store = fakeStore();
    await expect(claimFromFirstTouch(rpc, { share_ref: refCodeFor('install-1') }, store)).resolves.toBeNull();
    await expect(claimFromFirstTouch(rpc, { share_ref: '' }, store)).resolves.toBeNull();
    await expect(claimFromFirstTouch(rpc, null, store)).resolves.toBeNull();
    await expect(claimFromFirstTouch(rpc, { share_ref: CODE }, null)).resolves.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
});
