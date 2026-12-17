/**
 * referralbanner.js — the "You got a free month of Pro!" banner after a referral reward.
 *
 * The banner is shown once per redemption and persists across launches:
 *   - claimFromFirstTouch writes { code, ok, at } into dx_referral_claimed (js/referral.js).
 *   - A manual claim in Settings writes the same outcome inline and dispatches dx:referral-claimed.
 *   - refreshPro dispatches dx:referral-claimed after a successful auto claim.
 *   - This module reads dx_referral_claimed, compares its `at` to the last banner the user dismissed
 *     (dx_referral_banner_seen), and shows the banner when a newer successful claim exists.
 *
 * The banner links to the player's Pro status (openPaywall). It is dismissible and tracked.
 */

import { createElement, setText } from './dom.js';
import { track } from './analytics/index.js';

var CLAIMED_KEY = 'dx_referral_claimed';
var SEEN_KEY = 'dx_referral_banner_seen';

function safeStore() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; }
}

function readJson(key) {
  try { var s = safeStore(); var raw = s && s.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}

function writeJson(key, value) {
  try { var s = safeStore(); if (s) s.setItem(key, JSON.stringify(value)); } catch (e) { /* storage full */ }
}

/**
 * Should the referral banner be shown right now?
 * True when dx_referral_claimed has ok: true and its `at` is newer than dx_referral_banner_seen.
 */
export function shouldShowReferralBanner() {
  var claimed = readJson(CLAIMED_KEY);
  if (!claimed || !claimed.ok || !claimed.at) return false;
  var seen = readJson(SEEN_KEY);
  if (seen && seen.at && seen.at >= claimed.at) return false;
  return true;
}

/** Mark the current referral claim's banner as seen (dismissed). */
export function dismissReferralBanner() {
  var claimed = readJson(CLAIMED_KEY);
  if (claimed && claimed.at) {
    writeJson(SEEN_KEY, { at: claimed.at });
  }
}

/**
 * Note that a referral was just claimed successfully (manual claim path).
 * This writes the same shape claimFromFirstTouch uses, so the banner logic
 * works for both auto and manual claims.
 * @param {string} code the claimed code
 */
export function noteManualReferralClaim(code) {
  writeJson(CLAIMED_KEY, { code: code || '', ok: true, at: Date.now() });
}

/**
 * Build and return the referral banner element. The caller places it in the DOM.
 * @param {{onOpenPro: function, onDismiss?: function}} opts
 * @returns {HTMLElement|null} the banner, or null when it should not show
 */
export function buildReferralBanner(opts) {
  if (!shouldShowReferralBanner()) return null;
  opts = opts || {};
  var banner = createElement('div', { className: 'referral-banner', attributes: { role: 'status', id: 'referralFreeBanner' } });
  banner.style.cssText = 'text-align:center;padding:10px 14px;margin:8px 0;background:linear-gradient(135deg,rgba(80,200,120,0.18),rgba(0,180,100,0.10));border:2px solid var(--accent-green,#50c878);border-radius:12px;position:relative';
  var text = createElement('div', { text: '🎉 You got a free month of Pro!' });
  text.style.cssText = 'font-weight:800;font-size:14px;color:var(--accent-green,#50c878)';
  banner.appendChild(text);
  var sub = createElement('div', { text: 'A friend joined with your code. Tap to see your Pro status.' });
  sub.style.cssText = 'font-size:12px;color:var(--text-secondary,#aaa);margin-top:2px';
  banner.appendChild(sub);
  var tapArea = createElement('button', { className: 'btn btn-green btn-sm', text: 'See my Pro', attributes: { type: 'button', id: 'referralBannerProBtn' } });
  tapArea.style.cssText = 'margin-top:6px';
  tapArea.addEventListener('click', function () {
    track('referral_banner', { action: 'open_pro' });
    dismissReferralBanner();
    if (opts.onOpenPro) opts.onOpenPro();
  });
  banner.appendChild(tapArea);
  var dismiss = createElement('button', { text: '✕', className: 'referral-banner-close', attributes: { type: 'button', 'aria-label': 'Dismiss', id: 'referralBannerDismiss' } });
  dismiss.style.cssText = 'position:absolute;top:4px;right:8px;background:none;border:none;color:var(--text-muted,#888);font-size:16px;cursor:pointer;padding:4px';
  dismiss.addEventListener('click', function (e) {
    e.stopPropagation();
    track('referral_banner', { action: 'dismissed' });
    dismissReferralBanner();
    banner.remove();
    if (opts.onDismiss) opts.onDismiss();
  });
  banner.appendChild(dismiss);
  track('referral_banner', { action: 'shown' });
  return banner;
}

/** Tests: clear the banner state. */
export function resetReferralBannerForTest() {
  var s = safeStore();
  if (s) {
    try { s.removeItem(CLAIMED_KEY); } catch (e) { /* ignore */ }
    try { s.removeItem(SEEN_KEY); } catch (e) { /* ignore */ }
  }
}
