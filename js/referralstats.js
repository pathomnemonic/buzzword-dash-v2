/**
 * referralstats.js — local device counter for referral share taps.
 *
 * The server has no "invites sent" counter (share taps are analytics events, not server rows), so the
 * dashboard counts them locally. The number is labeled "on this device" in the UI.
 */

var SHARE_COUNT_KEY = 'dx_referral_shares';

function safeStore() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; }
}

/** Increment the local referral share count by one. Call after a successful shareText with kind 'referral'. */
export function countReferralShare() {
  var s = safeStore();
  if (!s) return;
  var n = Number(s.getItem(SHARE_COUNT_KEY)) || 0;
  try { s.setItem(SHARE_COUNT_KEY, String(n + 1)); } catch (e) { /* storage full */ }
}

/** Read the local referral share count. */
export function getReferralShareCount() {
  var s = safeStore();
  if (!s) return 0;
  return Number(s.getItem(SHARE_COUNT_KEY)) || 0;
}

/** Tests: reset the counter. */
export function resetReferralShareCount() {
  var s = safeStore();
  if (s) try { s.removeItem(SHARE_COUNT_KEY); } catch (e) { /* ignore */ }
}
