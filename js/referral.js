/**
 * referral.js — invite a friend, and you both get a month of Pro (database/referral.sql).
 *
 * A referral code is 12 lower-case hex characters, made by the server for one account (my_referral). Share links
 * carry it as ?r=<code>: it passes through the share-link cleaning in analytics/attribution.js unchanged, and its
 * length sets it apart from the 10 hex character install hash analytics used before (an install hash is not a
 * referral code and earns nothing).
 *
 * This file imports only from analytics/attribution.js, so analytics/index.js can import the cached code from here
 * for its share links without a cycle (analytics/index.js -> referral.js -> analytics/attribution.js). The cached
 * code lives here: pro.js fills it (setReferralCode, through fetchMyReferral) once the player signs in, and
 * analytics/index.js reads it back with getShareRef when it builds a share link. Until then, share links carry the
 * install hash exactly as before.
 *
 * `rpc` below is any function (name, args) that resolves to the function's jsonb answer — leaderboard._rpc fits
 * (its { success, data, error } wrapper is unwrapped here), and so does a plain Supabase rpc.
 */

import { refCodeFor } from './analytics/attribution.js';

var CLAIMED_KEY = 'dx_referral_claimed';

var _cachedCode = null;

/**
 * Keep only the code itself: lower case, hex characters only (the server does the same).
 * @param {*} input
 * @returns {string}
 */
export function normalizeReferralCode(input) {
  return String(input == null ? '' : input).toLowerCase().replace(/[^0-9a-f]/g, '');
}

/**
 * Is this a referral code? Exactly 12 lower-case hex characters — no shorter (an install hash is 10), no longer.
 * @param {*} s
 * @returns {boolean}
 */
export function isReferralCode(s) {
  return typeof s === 'string' && /^[0-9a-f]{12}$/.test(s);
}

/**
 * The code a share link should carry: the player's referral code when there is one, else their install hash.
 * @param {*} referralCode
 * @param {string} installId
 * @returns {string}
 */
export function shareRefFor(referralCode, installId) {
  return isReferralCode(referralCode) ? referralCode : refCodeFor(installId);
}

/**
 * Remember the signed-in player's referral code, so share links can carry it. Anything that is not a code clears it.
 * @param {*} code
 * @returns {string|null} the cached code
 */
export function setReferralCode(code) {
  _cachedCode = isReferralCode(code) ? code : null;
  return _cachedCode;
}

/** The cached referral code, or null when nobody signed in has given us one yet. */
export function getReferralCode() { return _cachedCode; }

/**
 * The code a share link should carry right now: the cached referral code, else the install hash.
 * @param {string} installId
 * @returns {string}
 */
export function getShareRef(installId) {
  return shareRefFor(_cachedCode, installId);
}

/** Unwrap a leaderboard._rpc answer ({ success, data, error }) into the jsonb itself; pass anything else through. */
function rpcData(res) {
  if (!res || typeof res !== 'object') return null;
  if (!('ok' in res) && ('success' in res || 'data' in res)) {
    return res.success === false ? { failed: true, error: res.error } : res.data;
  }
  return res;
}

/**
 * Ask the server for my referral code and how it is doing, and cache the code for share links.
 * @param {(name: string, args: object) => Promise<*>} rpc
 * @returns {Promise<{code: string, joined: number, earnedDays: number}|null>} null on any failure
 *   (signed out, a guest, offline): share links just keep carrying the install hash.
 */
export function fetchMyReferral(rpc) {
  if (typeof rpc !== 'function') return Promise.resolve(null);
  return Promise.resolve().then(function () { return rpc('my_referral', {}); }).then(function (res) {
    var d = rpcData(res);
    if (!d || d.failed || !d.ok || !isReferralCode(d.code)) return null;
    setReferralCode(d.code);
    return { code: d.code, joined: Number(d.joined) || 0, earnedDays: Number(d.earned_days) || 0 };
  }).catch(function () { return null; });
}

/**
 * Join through a friend's code. Both sides get 30 days of Pro when it works.
 * @param {(name: string, args: object) => Promise<*>} rpc
 * @param {*} code what the player typed or arrived with (cleaned here, and again on the server)
 * @returns {Promise<object>} { ok: true, days: 30, until } or { ok: false, error }
 */
export function claimReferral(rpc, code) {
  var norm = normalizeReferralCode(code);
  if (!isReferralCode(norm)) return Promise.resolve({ ok: false, error: 'That code is not valid.' });
  if (typeof rpc !== 'function') return Promise.resolve({ ok: false, error: 'Referrals need an account. Sign in first.' });
  return Promise.resolve().then(function () { return rpc('claim_referral', { p_code: norm }); }).then(function (res) {
    var d = rpcData(res);
    if (!d) return { ok: false, error: 'Could not check that code.' };
    if (d.failed) return { ok: false, error: d.error || 'Could not check that code.' };
    return d;
  }).catch(function () { return { ok: false, error: 'Could not check that code.' }; });
}

/**
 * A player who arrived through a friend's link is claimed automatically once their real account exists: when the
 * first touch carries a referral code, claim it once and note the outcome in the store, so it is not retried on
 * every boot. The server's rules stay the authority (one claim per account, ever; a guest or a bad code is
 * refused there) — a refused claim is still noted, and the code can always be typed in by hand instead.
 * @param {(name: string, args: object) => Promise<*>} rpc
 * @param {object|null} touch the stored first touch (analytics/attribution.js firstTouch)
 * @param {Storage} store where the outcome is noted
 * @returns {Promise<object|null>} the claim result, or null when there was nothing to do
 */
export function claimFromFirstTouch(rpc, touch, store) {
  if (!touch || !isReferralCode(touch.share_ref)) return Promise.resolve(null);
  if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') return Promise.resolve(null);
  if (typeof rpc !== 'function') return Promise.resolve(null);
  try { if (store.getItem(CLAIMED_KEY)) return Promise.resolve(null); } catch (e) { return Promise.resolve(null); }
  return claimReferral(rpc, touch.share_ref).then(function (res) {
    try { store.setItem(CLAIMED_KEY, JSON.stringify({ code: touch.share_ref, ok: !!(res && res.ok), at: Date.now() })); } catch (e) { /* storage full: the server still allows only one claim */ }
    return res;
  });
}
