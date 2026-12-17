/**
 * pro.js — Dx Dash Pro: who has it, what is limited without it, and how it is bought.
 *
 * Pro ships ON (see proconfig.js for what it limits and how the remote file changes that). Free players get 300
 * hand-spread cards plus the game; Pro (a subscription, or a one-time Lifetime purchase) unlocks the whole library and
 * the study tools; a one-time "Full Library" purchase unlocks just the cards.
 *
 * It only limits things when there is a way to pay: in the phone apps once the store answered with the products, on the
 * web when a payment link is set (VITE_PRO_WEB_URL). A build with no way to pay (a local build, a store with the
 * products not set up yet) limits nothing and shows no Pro screens, so nobody is ever locked out of something they
 * cannot buy. `proLive()` is that test; everything below uses it.
 *
 * Where Pro comes from:
 *   - the store (phone apps): an active subscription or the Lifetime purchase, read from the store itself;
 *   - the server (database/pro.sql): a web payment, a promo code, a school seat, granted to the player's account.
 * The result is kept on the device so Pro keeps working offline (a store or server answer is trusted for 3 days
 * without a fresh check; Lifetime does not expire).
 */

import { FEATURES } from './features.js';
import { proConfig } from './remoteconfig.js';
import { GATE_FEATURES } from './proconfig.js';
import { getIap } from './iap.js';
import { storage } from './storage.js';
import { isNative, getNativePlatform } from './native.js';
import { track, getReferralTouch, getReferralStore } from './analytics/index.js';
import { fetchMyReferral, claimFromFirstTouch } from './referral.js';
import { PREMIUM_ITEMS, itemProductId, premiumCents, formatUsd } from './premium.js';

var CACHE_KEY = 'dx_pro';
var USE_KEY = 'dx_pro_use';
var DEBUG_KEY = 'dx_pro_debug';
// The debug hooks below (dx_pro_debug, dx_pro_force_sell, setProDebug) exist only where a developer or a test
// build can reach them: a dev server (import.meta.env.DEV) or the CI build, which sets VITE_FEATURE_DEBUG=1
// like VITE_FEATURE_LOCKER_ITEMS. A shipped build leaves the flag unset and DEV is false, so the hooks are
// never honored there. (Before this gate, anyone could open the shipped app with ?debug=1, set dx_pro_debug
// in the console and have Pro for good, across sessions and account changes.)
var DEBUG_BUILD = (typeof import.meta !== 'undefined' && import.meta.env && (import.meta.env.DEV || import.meta.env.VITE_FEATURE_DEBUG === '1')) ? true : false;
var SELL_KEY = 'dx_pro_sell';
var LIB_KEY = 'dx_pro_lib';
var FOREVER = 100 * 365 * 24 * 60 * 60 * 1000;
var GRACE_MS = 3 * 24 * 60 * 60 * 1000;
var STORE_DOUBT_MS = 6 * 60 * 60 * 1000;
var SYNC_KEY = 'dx_pro_synced';
var TRIAL_KEY = 'dx_pro_trialavail';
var CANCEL_KEY = 'dx_pro_cancel_started';
var SYNC_EVERY_MS = 12 * 60 * 60 * 1000;
var SYNC_RETRY_MS = 10 * 60 * 1000;
var SYNC_TRY_KEY = 'dx_pro_sync_try';
var PENDING_KEY = 'dx_pro_pending';
var PENDING_MS = 3 * 24 * 60 * 60 * 1000;

export var PRO_PLAN_INFO = {
  dxdash_pro_yearly: { label: 'Yearly', blurb: 'BEST VALUE', rank: 1 },
  dxdash_pro_pass3m: { label: '3-Month Dedicated Pass', blurb: 'For your exam window', rank: 2 },
  dxdash_pro_monthly: { label: 'Monthly', blurb: 'Cancel any time', rank: 3 },
  dxdash_pro_lifetime: { label: 'Lifetime', blurb: 'Pay once, keep it', rank: 4 }
};

/** What Pro gives (shown on the paywall). Keep in step with the gates in proconfig.js. */
export var PRO_BENEFITS = [
  'All 3,010 cards (free is 300)',
  'Detailed stats: subjects, weak spots, exam pacing, export',
  'Anki import and unlimited custom cards',
  'Every "why" explanation, unlimited exam-sim blocks',
  'Play with no connection (offline pack)',
  'Keeps a solo developer making the game'
];

/**
 * What Pro gives, one entry per gate in proconfig.js (id = the gate), for the detail list in the Pro popup.
 * `free` says what a free player has, so the difference is clear.
 */
export var PRO_FEATURES = [
  { id: 'card_library', icon: '🗂', title: '10× more cards: the whole bank', detail: 'All 3,010 cards across every subject and system, not just 300.', free: 'Free: 300 cards' },
  { id: 'monthly_gift', icon: '🎁', title: 'A free Locker item', detail: 'Pick any one hero, trail, monster or map in the shop, on the house.', free: 'Free: buy with coins' },
  { id: 'mode_study', icon: '📖', title: 'Study mode', detail: 'Relaxed runs with a teaching point after every answer and no lives lost.', free: 'Free: not included' },
  { id: 'mode_weakness', icon: '🎯', title: 'Weakness mode', detail: 'Runs built from the cards you miss most, until they stick.', free: 'Free: not included' },
  { id: 'mp_modes', icon: '⚔️', title: 'Every Versus mode', detail: 'Sudden Death and Race, on top of High Score.', free: 'Free: High Score only' },
  { id: 'explanations', icon: '💡', title: 'Every "why" explanation', detail: 'See why the answer is right and why the others are not, after every miss.', free: 'Free: 8 a day' },
  { id: 'exam_sim', icon: '⏱', title: 'Exam Sim', detail: 'Timed blocks with pacing, flagged questions and a score report.', free: 'Free: not included' },
  { id: 'analytics_detail', icon: '📊', title: 'Detailed stats', detail: 'Subject and system breakdowns, weak spots, exam pacing, and export to a file.', free: 'Free: the basics' },
  { id: 'custom_cards', icon: '✏️', title: 'Unlimited custom cards', detail: 'Write your own cards for anything your course throws at you.', free: 'Free: 25 cards' },
  { id: 'anki_import', icon: '📥', title: 'Anki import', detail: 'Bring in your existing Anki decks and play them in the game.', free: 'Free: not included' },
  { id: 'missed_cards', icon: '🩹', title: 'Cards I miss', detail: 'A flashcard deck built from the cards you get wrong most, until they stick.', free: 'Free: not included' },
  { id: 'browse_cards', icon: '🔎', title: 'Browse every card', detail: 'Search the whole library by subject or text, flag mistakes and see your stats per card.', free: 'Free: not included' },
  { id: 'my_cards', icon: '📝', title: 'My cards', detail: 'Your own cards, your Anki decks and saved decks, all in one place.', free: 'Free: not included' },
  { id: 'offline_pack', icon: '✈️', title: 'Play with no connection', detail: 'Download your subjects once and study on a plane, a train or bad hospital wifi.', free: 'Free: online only' }
];

function store() { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } }
function readJson(key, fallback) { try { var s = store(); var raw = s && s.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; } }
function writeJson(key, value) { try { var s = store(); if (s) s.setItem(key, JSON.stringify(value)); } catch (e) { /* storage full: this session still has it */ } }

/** True when Pro is switched on in the config (it is, by default; the remote file can switch it off). */
export function proEnabled() { return FEATURES.backend && !!proConfig().enabled; }

var _sellable = false;
function savedSellable() { try { var s = store(); return !!(s && s.getItem(SELL_KEY) === '1'); } catch (e) { return false; } }

/** Is there a way to pay right now? Phone: the store has the products. Web: a payment link is set. */
export function proSellable() { return _sellable || savedSellable() || !!FEATURES.pro; }

/** Pro limits things and shows its screens only when it is on AND something can be bought (or Pro is already owned). */
export function proLive() { return proEnabled() && (proSellable() || cachedActive()); }

/** Tests: pretend the store has the products (or not). */
export function setSellableForTest(on) { _sellable = !!on; try { var s = store(); if (s) s.removeItem(SELL_KEY); } catch (e) { /* ignore */ } }

function setSellable(on) { _sellable = !!on; try { var s = store(); if (s) s.setItem(SELL_KEY, on ? '1' : '0'); } catch (e) { /* ignore */ } }

/**
 * Find out whether anything can be bought and remember the answer for the next launch. Phone: asks the store. Web: is a
 * payment link set. Safe to call any time.
 */
export function probeSellable(deps) {
  deps = deps || {};
  if (!proEnabled()) return Promise.resolve(false);
  var iap = deps.iap || getIap();
  if (!isNative()) {
    // (a debug build's page can pretend the web can sell, to try the screens)
    var forced = false;
    try { forced = DEBUG_BUILD && /[?&]debug=1(&|$)/.test(location.search) && store().getItem('dx_pro_force_sell') === '1'; } catch (e) { forced = false; }
    var web = webCheckoutEnabled() || !!proWebUrl('x') || forced;
    setSellable(web);
    return Promise.resolve(web);
  }
  return proPlans(iap).then(function (plans) {
    var ok = plans.length > 0 || !!iap.product(proConfig().library);
    setSellable(ok);
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:pro-changed'));
    return ok;
  }).catch(function () { return false; });
}

/**
 * Premium Locker items this member has paid for (from the server, or the store) become theirs here. Only ever adds: a failed
 * or empty answer can never take an item away.
 */
export function grantOwnedItems(ids, serverIds, uid) {
  if (!storage || !storage.data || !storage.data.progression || !Array.isArray(ids)) return 0;
  var owned = storage.data.progression.ownedItems;
  var added = [];
  ids.forEach(function (id) {
    if (typeof id === 'string' && /^[a-z0-9_]{3,64}$/.test(id) && owned.indexOf(id) < 0) { owned.push(id); added.push(id); }
  });
  if (uid && Array.isArray(serverIds) && serverIds.length && storage.notePaidItems) {
    try { storage.notePaidItems(uid, serverIds.filter(function (id) { return typeof id === 'string' && /^[a-z0-9_]{3,64}$/.test(id); })); } catch (e) { /* best effort */ }
  }
  if (added.length) {
    try { storage.save(); } catch (e) { /* kept in memory; saved next time */ }
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:items-granted', { detail: { items: added } }));
  }
  return added.length;
}

/** Did the server last say this account can still start its free 7-day trial? */
export function trialAvailable() { return !!readJson(TRIAL_KEY, { available: false }).available; }

function dueForSync(now) {
  var s = store();
  var at = s ? Number(s.getItem(SYNC_KEY)) || 0 : 0;
  var tried = s ? Number(s.getItem(SYNC_TRY_KEY)) || 0 : 0;
  if (tried && now >= tried && now - tried < SYNC_RETRY_MS) return false; // (a failed check is not repeated at once)
  return !at || now - at > SYNC_EVERY_MS || at > now;
}
function syncRetryDue(now) {
  var s = store();
  var tried = s ? Number(s.getItem(SYNC_TRY_KEY)) || 0 : 0;
  return !tried || now < tried || now - tried >= SYNC_RETRY_MS;
}
function markSynced(now) { try { var s = store(); if (s) s.setItem(SYNC_KEY, String(now)); } catch (e) { /* ignore */ } }

/**
 * A payment is on its way. Noted as soon as the player is sent to pay, so that even if they close the tab, lose the
 * connection or the payment event is slow, every check after this one asks Stripe directly (at most every 10 minutes)
 * until it shows up, for up to three days. Nothing paid for is ever left locked.
 */
export function markPaymentPending(now) {
  writeJson(PENDING_KEY, { at: typeof now === 'number' ? now : Date.now() });
}
export function paymentPending(now) {
  var p = readJson(PENDING_KEY, null);
  var t = typeof now === 'number' ? now : Date.now();
  return !!(p && p.at && t - p.at < PENDING_MS && p.at <= t + 60000);
}
export function clearPaymentPending() { try { var s = store(); if (s) s.removeItem(PENDING_KEY); } catch (e) { /* ignore */ } }

/**
 * Someone else is using this device now (signed out, or a different account signed in): what the server said about the
 * last account's Pro is put away at once, rather than shown to the next person for days. A purchase through the phone's
 * own store belongs to the phone's store account, not to a login, so it stays.
 */
export function forgetServerPro() {
  var c = readJson(CACHE_KEY, null);
  if (c && c.source !== 'store') { try { var s = store(); if (s) { s.removeItem(CACHE_KEY); s.removeItem(TRIAL_KEY); s.removeItem(SYNC_KEY); s.removeItem(SYNC_TRY_KEY); s.removeItem(PENDING_KEY); s.removeItem(LIB_KEY); } } catch (e) { /* ignore */ } }
  if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:pro-changed'));
}

function cachedActive() { var c = readJson(CACHE_KEY, null); return !!(c && c.active); }

/** Debug builds only (see DEBUG_BUILD): force Pro on or off to try the screens. A shipped build ignores this. */
export function setProDebug(on) { if (!DEBUG_BUILD) return; try { var s = store(); if (s) { if (on === null) s.removeItem(DEBUG_KEY); else s.setItem(DEBUG_KEY, on ? '1' : '0'); } } catch (e) { /* ignore */ } }

/**
 * Combine what the sources said into one answer. Pure.
 * @param {Array<{source: string, active: boolean, until?: number, plan?: string, trial?: boolean}>} found fresh answers
 * @param {{source?: string, plan?: string, trial?: boolean, until?: number, provenAt?: number}|null} cached the last good answer
 * @param {{now: number, fresh: boolean}} o fresh: the sources were actually asked this time
 */
export function combineStatus(found, cached, o) {
  var now = o.now;
  // A cached proof stamped far in the future is not proof: the cache is
  // plain local storage, and a provenAt ahead of the clock would keep every
  // freshness test below passing indefinitely, so nothing would ever
  // revalidate. Clamp it the way paymentPending already clamps its own
  // timestamp (a minute of clock skew is allowed).
  if (cached && cached.provenAt && cached.provenAt > now + 60000) {
    cached = Object.assign({}, cached, { provenAt: now });
  }
  var best = null;
  (found || []).forEach(function (f) {
    if (!f || !f.active) return;
    var until = typeof f.until === 'number' ? f.until : now + 2 * 24 * 60 * 60 * 1000;
    if (!best || until > best.until) best = { source: f.source, plan: f.plan || 'pro', trial: !!f.trial, until: until, provenAt: now, since: f.since };
  });
  if (best) return { active: true, source: best.source, plan: best.plan, trial: best.trial, until: best.until, provenAt: now, since: best.since };
  if (o.fresh) {
    // Freshness is per source: a membership is only revoked when the source it came
    // from was actually asked this time. If the store answered but the server did
    // not, a server membership is not the store's to revoke (and the other way
    // round); the unasked source's last good answer is kept on the offline terms.
    var cachedAsked = !cached || !cached.source || !o.freshSources || !!o.freshSources[cached.source] || (cached.source === 'code' && !!o.freshSources.server);
    if (cached && cached.source && !cachedAsked) {
      if (cached.until && cached.provenAt && (cached.until > now || cached.provenAt + GRACE_MS > now)) {
        return { active: true, source: cached.source || '', plan: cached.plan || 'pro', trial: !!cached.trial, until: cached.until, provenAt: cached.provenAt, since: cached.since };
      }
      return { active: false, source: '', plan: '', trial: false, until: 0, provenAt: (cached && cached.provenAt) || 0 };
    }
    // A purchase through the store is not taken back on one "not owned" answer: the store can answer before it has loaded
    // purchases. It has to keep saying so for a while (and the paid period has to be over) before Pro goes.
    if (cached && cached.source === 'store' && cached.until > now && cached.provenAt && now - cached.provenAt < STORE_DOUBT_MS) {
      return { active: true, source: 'store', plan: cached.plan || 'pro', trial: false, until: cached.until, provenAt: cached.provenAt, since: cached.since };
    }
    return { active: false, source: '', plan: '', trial: false, until: 0, provenAt: now };
  }
  // Could not ask: keep the last good answer while its paid period runs, plus the
  // same short grace isPro allows after it ends. (The old condition also required a
  // recent proof, so a member paid months ahead was written back as lapsed the
  // first time a refresh ran more than three days after the last good check.)
  if (cached && cached.until && cached.provenAt && (cached.until > now || cached.provenAt + GRACE_MS > now)) {
    return { active: true, source: cached.source || '', plan: cached.plan || 'pro', trial: !!cached.trial, until: cached.until, provenAt: cached.provenAt, since: cached.since };
  }
  return { active: false, source: '', plan: '', trial: false, until: 0, provenAt: (cached && cached.provenAt) || 0 };
}

/** Does this player have Pro right now? (From the saved answer; always false while Pro is dormant.) */
export function isPro(now) {
  if (!proEnabled()) return false;
  var s = store();
  if (DEBUG_BUILD) {
    var dbg = s && s.getItem(DEBUG_KEY);
    if (dbg === '1') return true;
    if (dbg === '0') return false;
  } else if (s) {
    // A shipped build never honors the debug switch. Clear one a ?debug=1 page left behind, so it cannot
    // outlive that page or leak to the next account on this device.
    try { if (s.getItem(DEBUG_KEY) !== null) s.removeItem(DEBUG_KEY); } catch (e) { /* ignore */ }
  }
  var c = readJson(CACHE_KEY, null);
  if (!c || !c.active) return false;
  var t = typeof now === 'number' ? now : Date.now();
  // Same future stamp clamp as combineStatus: a provenAt far ahead of the
  // clock must not extend the grace window indefinitely.
  var provenAt = Math.min(c.provenAt || 0, t + 60000);
  return (c.until > t) || (provenAt + GRACE_MS > t);
}

/** The saved answer, for screens: {active, source, plan, trial, until}. */
export function proStatus() {
  var c = readJson(CACHE_KEY, null) || { active: false, source: '', plan: '', trial: false, until: 0 };
  return { active: isPro(), source: c.source || '', plan: c.plan || '', trial: !!c.trial, until: c.until || 0, since: c.since || 0 };
}

function planName(productId) { return String(productId || '').replace(/^dxdash_pro_/, '') || 'pro'; }

/**
 * Ask the sources (the store, and the server when signed in) and save the answer.
 * @param {{lb?: any, now?: number}} [deps] lb: the leaderboard service, for the server answer
 */
export function refreshPro(deps) {
  deps = deps || {};
  if (!proEnabled()) return Promise.resolve(proStatus());
  var now = typeof deps.now === 'number' ? deps.now : Date.now();
  var iap = deps.iap || getIap();
  var asked = 0;
  var askedStore = false;
  var askedServer = false;
  var libraryStore = null;   // what the phone's store said about the library (null: never answered)
  var libraryServer = null;  // what the server said about the library (null: never answered)
  var ownedItems = [];
  var storeItems = [];      // owned through the phone's store: never taken back by the server
  var serverItems = null;   // what the server lists as paid for (null until it has answered properly)
  var found = [];
  var jobs = [];
  jobs.push(iap.start().then(function (ok) {
    if (!ok) return;
    asked++;
    askedStore = true;
    proConfig().plans.forEach(function (id) {
      if (iap.owned(id)) found.push({ source: 'store', active: true, plan: planName(id), until: /lifetime/.test(id) ? Date.now() + FOREVER : undefined });
    });
    libraryStore = !!iap.owned(proConfig().library);
    Object.keys(PREMIUM_ITEMS).forEach(function (id) { if (iap.owned(itemProductId(id))) { ownedItems.push(id); storeItems.push(id); } });
  }).catch(function () { /* the store did not answer */ }));
  var lb = deps.lb;
  if (lb && lb.isAuthenticated && lb.isAuthenticated() && lb.getMyPro) {
    // (a phone-store purchase is first checked with the store and attached to the account, so what the server says below includes it)
    jobs.push((iapVerifyEnabled() ? iap.start().catch(function () { return false; }).then(function () { return verifyStorePurchases(lb, iap, { now: now }); }).catch(function () { return 0; }) : Promise.resolve(0)).then(function () { return lb.getMyPro(); }).then(function (r) {
      // The answer is only read here, never acted on: whether the account may still start its one free
      // trial is remembered for the offer (trialAvailable), and the trial itself starts only from the
      // player's own tap on that offer (startProTrial below). Starting it here, as this used to, burned
      // the one trial start_my_trial allows the first time a player merely signed in.
      if (!r || r.error) return; // no answer: keep what we had (never read a failed call as "no Pro")
      asked++;
      askedServer = true;
      writeJson(TRIAL_KEY, { available: !!r.trial_available });
      if (Array.isArray(r.items)) { ownedItems = ownedItems.concat(r.items); if (r.signed_in === true) serverItems = (serverItems || []).concat(r.items); } // (an answer that does not say it was for a signed-in account is never taken as proof that something is gone)
      // The library answer is only trusted to take the unlock away when it names a
      // signed in account; a positive answer is believed from any proper reply. (It
      // used to only ever be set to true on web, so a refunded or previous account's
      // unlock was never taken back and leaked to the next account on the device.)
      if (r.signed_in === true) libraryServer = !!r.library;
      else if (r.library) libraryServer = true;
      if (r && r.active) found.push({ source: r.source === 'code' ? 'code' : 'server', active: true, until: r.until ? new Date(r.until).getTime() : undefined, plan: r.plan, trial: !!r.trial, since: r.since ? new Date(r.since).getTime() : undefined });
    }).catch(function () { /* offline */ }));
    // Referrals ride along with the Pro sync: fetch my code (it is cached, so share links carry it from now on),
    // and if this player arrived through a friend's link, claim it once now that a real account exists — a claim
    // grants both sides 30 days, so Pro is asked again and the fresh answer joins `found` before it is combined.
    if (lb._rpc) {
      var referralRpc = function (name, args) { return lb._rpc(name, args); };
      jobs.push(fetchMyReferral(referralRpc).then(function (info) {
        if (!info) return null; // signed out, a guest, or offline: nothing to claim, share links keep the install hash
        return claimFromFirstTouch(referralRpc, getReferralTouch(), getReferralStore()).then(function (res) {
          if (!res || !res.ok) return null;
          return lb.getMyPro().then(function (r2) {
            if (r2 && !r2.error && r2.active) found.push({ source: 'server', active: true, until: r2.until ? new Date(r2.until).getTime() : undefined, plan: r2.plan, trial: !!r2.trial, since: r2.since ? new Date(r2.since).getTime() : undefined });
            // Tell the UI a referral reward just landed, so the banner can appear
            if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:referral-claimed'));
            return res;
          });
        });
      }).catch(function () { /* referrals are optional */ }));
    }
  }
  return Promise.all(jobs).then(function () {
    // This account may have paid for something whose payment event never reached us: ask Stripe (through the checkout
    // function) and let it grant what is missing. At most every 12 hours (at once after a purchase), and only for a real
    // account on the website. It only ever adds.
    var pending = paymentPending(now);
    if (webCheckoutEnabled() && hasAccount(lb) && lb.proFunction && (deps.forceSync || (pending ? syncRetryDue(now) : dueForSync(now)))) {
      try { var ss = store(); if (ss) ss.setItem(SYNC_TRY_KEY, String(now)); } catch (e) { /* ignore */ }
      return lb.proFunction('sync').then(function (res) {
        if (res && res.ok) markSynced(now);
        if (res && res.ok && res.granted && res.granted.length) { clearPaymentPending(); return lb.getMyPro(); }
        return null;
      }).then(function (r) {
        if (r && !r.error) {
          askedServer = true;
          if (r.signed_in === true) libraryServer = !!r.library;
          else if (r.library) libraryServer = true;
        }
        if (r && Array.isArray(r.items)) { ownedItems = ownedItems.concat(r.items); if (r.signed_in === true) serverItems = (serverItems || []).concat(r.items); }
        if (r && r.active && !found.length) found.push({ source: 'server', active: true, until: r.until ? new Date(r.until).getTime() : undefined, plan: r.plan, trial: !!r.trial, since: r.since ? new Date(r.since).getTime() : undefined });
      }).catch(function () { /* the next refresh tries again */ });
    }
  }).then(function () {
    var itemUid = lb && lb.getUserId && hasAccount(lb) ? lb.getUserId() : '';
    grantOwnedItems(ownedItems, serverItems, itemUid);
    // a refunded or charged-back item is taken back (only when the server answered properly, twice in a row, for this account)
    if (itemUid && serverItems && storage.reconcilePaidItems) {
      var taken = storage.reconcilePaidItems(itemUid, serverItems, storeItems);
      if (taken.length && typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:items-revoked', { detail: { items: taken } }));
    }
    var before = isPro(now);
    var prev = readJson(CACHE_KEY, null);
    var uid = lb && lb.getUserId && lb.isAuthenticated && lb.isAuthenticated() ? lb.getUserId() : '';
    // a different account's answer is not this one's to fall back on
    if (prev && prev.source !== 'store' && prev.uid && uid && prev.uid !== uid) prev = null;
    var next = combineStatus(found, prev, { now: now, fresh: asked > 0, freshSources: { store: askedStore, server: askedServer } });
    if (uid && next.source !== 'store') next.uid = uid;
    if (next.active && !(next.since > 0)) {
      // no start date from the server (the store, or a code): the first time this install saw Pro, kept while it carries on,
      // and begun again after a lapse or when a trial becomes a purchase
      var carries = prev && prev.active && prev.since > 0 && !(prev.trial && !next.trial);
      next.since = carries ? prev.since : now;
    }
    if (!next.active) next.since = 0;
    writeJson(CACHE_KEY, next);
    var libBefore = libraryUnlocked();
    // The library unlock belongs to whichever source granted it; it is rewritten
    // whenever at least one source actually answered, and left alone otherwise.
    var libraryOwned = (libraryStore === null && libraryServer === null) ? null : (libraryStore === true || libraryServer === true);
    if (libraryOwned !== null) writeJson(LIB_KEY, { owned: !!libraryOwned, uid: itemUid });
    if (libraryUnlocked() !== libBefore && typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:library-changed'));
    if (isPro(now) !== before && typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:pro-changed'));
    return proStatus();
  });
}

/**
 * Start the account's one free 7-day trial. This is the only place a trial ever starts, and it is called
 * only from the player's own tap on the trial offer (proui.js): the server allows exactly one start per
 * account, so a start must never happen as a side effect of signing in or of a status refresh.
 * Resolves the Pro status after the start.
 */
export function startProTrial(lb) {
  if (!lb || !lb.startProTrial) return Promise.resolve(proStatus());
  return lb.startProTrial().then(function (t) {
    if (!t || !t.ok) return proStatus();
    return refreshPro({ lb: lb }).then(function (st) {
      if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:pro-trial-started'));
      return st;
    });
  }).catch(function () { return proStatus(); });
}

/**
 * Is purchase checking on? It needs a build made with VITE_IAP_VERIFY=1 (once the iap-verify function and its store
 * secrets are live) and a real account on the phone.
 */
export function iapVerifyEnabled() {
  var env = (typeof import.meta !== 'undefined' && import.meta.env) || {};
  return String(env.VITE_IAP_VERIFY || '') === '1' && !!env.VITE_SUPABASE_URL && isNative();
}

var VERIFIED_KEY = 'dx_iap_verified';
var VERIFY_EVERY_MS = 12 * 60 * 60 * 1000;

/**
 * Have the server check each phone-store purchase this player owns with the store itself, so it becomes part of their
 * account (and a refund is noticed). A purchase is checked when first seen and then twice a day. Never throws and never
 * takes anything away by itself: the server decides, and an error changes nothing.
 * @returns {Promise<number>} how many were sent
 */
export function verifyStorePurchases(lb, iap, o) {
  o = o || {};
  var now = typeof o.now === 'number' ? o.now : Date.now();
  if (!iapVerifyEnabled() || !hasAccount(lb) || !lb.iapVerify || !iap || !iap.receipt) return Promise.resolve(0);
  var platform = getNativePlatform();
  var ids = proConfig().plans.concat(Object.keys(PREMIUM_ITEMS).map(itemProductId));
  var seen = readJson(VERIFIED_KEY, {});
  var jobs = [];
  ids.forEach(function (id) {
    if (!iap.owned(id)) return;
    if (seen[id] && now - seen[id] < VERIFY_EVERY_MS && seen[id] <= now) return;
    var token = iap.receipt(id);
    if (!token) return;
    jobs.push(lb.iapVerify(platform, id, token).then(function (r) {
      if (r && !r.error) { seen[id] = now; writeJson(VERIFIED_KEY, seen); }
    }).catch(function () { /* the next refresh tries again */ }));
  });
  return Promise.all(jobs).then(function () { return jobs.length; });
}

/** Register the Pro products with the store connection. Call before the store starts (see main.js). */
export function registerProProducts() {
  var cfg = proConfig();
  getIap().add(cfg.plans.map(function (id) { return { id: id, kind: /lifetime/.test(id) ? 'nonconsumable' : 'subscription' }; })
    .concat(Object.keys(PREMIUM_ITEMS).map(function (id) { return { id: itemProductId(id), kind: 'nonconsumable' }; })));
}

/** Did this player buy the one-time Full Library unlock? */
export function ownsLibrary() { return !!readJson(LIB_KEY, { owned: false }).owned; }

/** May this player use every card? (Always yes while Pro is not live, with Pro, or after buying the Full Library.) */
export function libraryUnlocked() {
  if (!proLive()) return true;
  var cfg = proConfig();
  if (!cfg.gates.card_library) return true;
  return isPro() || ownsLibrary();
}

/** Buy the one-time Full Library unlock. */
export function buyLibrary(deps) {
  deps = deps || {};
  var iap = deps.iap || getIap();
  return iap.order(proConfig().library).then(function (res) {
    if (res.ok) {
      writeJson(LIB_KEY, { owned: true });
      if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:library-changed'));
    }
    return res;
  });
}

/** The Full Library offer from the store: {id, price, micros, currency}, or null. */
export function libraryOffer(iap) {
  iap = iap || getIap();
  return iap.start().then(function (ok) {
    if (!ok) return null;
    var id = proConfig().library;
    var pr = iap.price(id);
    return pr && iap.product(id) ? { id: id, price: pr.price, micros: pr.micros, currency: pr.currency } : null;
  });
}

/** The plans the store offers right now: [{id, label, blurb, price, micros, currency, trialDays, period}], best value first. */
export function proPlans(iap) {
  iap = iap || getIap();
  return iap.start().then(function (ok) {
    if (!ok) return [];
    return proConfig().plans.map(function (id) {
      var pr = iap.price(id);
      if (!pr || !iap.product(id)) return null;
      var info = PRO_PLAN_INFO[id] || { label: planName(id), blurb: '', rank: 9 };
      return { id: id, label: info.label, blurb: info.blurb, rank: info.rank, price: pr.price, micros: pr.micros, currency: pr.currency, trialDays: pr.trialDays, period: pr.period };
    }).filter(Boolean).sort(function (a, b) { return a.rank - b.rank; });
  });
}

/** Buy a plan. @returns {Promise<{ok: boolean, cancelled?: boolean, error?: string}>} */
export function buyPlan(id, deps) {
  deps = deps || {};
  var iap = deps.iap || getIap();
  return iap.order(id).then(function (res) {
    if (!res.ok) return res;
    // the store has confirmed: read it back (and wait a moment if the store is slow to show it)
    return refreshPro(Object.assign({}, deps, { iap: iap })).then(function (st) {
      if (!st.active) {
        // trust the purchase for now; the next check will confirm it
        writeJson(CACHE_KEY, { active: true, source: 'store', plan: planName(id), trial: false, until: Date.now() + 2 * 24 * 60 * 60 * 1000, provenAt: Date.now() });
        if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:pro-changed'));
      }
      return res;
    });
  });
}

/** Can this player cancel? A paying subscriber (not a trial, a code or a lifetime purchase). */
export function canCancel() {
  var st = proStatus();
  return !!st.active && !st.trial && /^(yearly|monthly|pass3m)$/.test(st.plan);
}

var _subState = null;
/**
 * What the billing system really says about this member's subscription (web only; the stores do not tell us).
 * Resolves { known, renewing, cancelling, endsAt } and never guesses: when it cannot find out, known is false.
 */
export function subscriptionState(lb, o) {
  o = o || {};
  if (isNative() || !lb || !lb.proFunction || !hasAccount(lb)) return Promise.resolve({ known: false });
  if (!o.force && _subState && Date.now() - _subState.at < 5 * 60 * 1000) return Promise.resolve(_subState.value);
  return lb.proFunction('subscription').then(function (r) {
    if (!r || !r.ok) return { known: false };
    var v = r.status === 'none'
      ? { known: true, renewing: false, cancelling: false, endsAt: 0, none: true }
      : { known: true, renewing: !r.cancel_at_period_end, cancelling: !!r.cancel_at_period_end, endsAt: r.ends ? new Date(r.ends).getTime() : 0 };
    _subState = { at: Date.now(), value: v };
    return v;
  }).catch(function () { return { known: false }; });
}

/**
 * The member went to cancel earlier: did they actually do it? Looks at the billing system, tells them the truth either way,
 * and forgets the note. Resolves null when there was nothing to check or the answer is not known yet (it asks again later).
 */
export function checkCancelFollowThrough(lb) {
  var s = store();
  var at = s ? Number(s.getItem(CANCEL_KEY)) || 0 : 0;
  if (!at) return Promise.resolve(null);
  if (Date.now() - at > 3 * 86400000) { try { s.removeItem(CANCEL_KEY); } catch (e) { /* ignore */ } return Promise.resolve(null); }
  return subscriptionState(lb, { force: true }).then(function (v) {
    if (!v.known) return null;
    try { s.removeItem(CANCEL_KEY); } catch (e) { /* ignore */ }
    try { track('subscription_cancel_check', { cancelled: !!v.cancelling || !!v.none, ends_at: v.endsAt ? new Date(v.endsAt).toISOString().slice(0, 10) : '' }); } catch (e) { /* ignore */ }
    return { cancelled: !!v.cancelling || !!v.none, endsAt: v.endsAt, none: !!v.none };
  });
}

/** Take a subscriber to where they cancel: the store's subscriptions page in the apps, Stripe's cancel step on the web. */
export function cancelSubscription(lb, nav) {
  // Route by where the subscription actually lives, not by the device in
  // hand: a subscription taken out on the web is held by Stripe, and the
  // phone store's subscriptions page cannot cancel it (it knows nothing
  // about it). Only a store subscription goes to the store page.
  if (proStatus().source !== 'server' && isNative()) { getIap().manage(); return Promise.resolve({ ok: true }); }
  // remember that they went to cancel, so on coming back we can check whether they did (and never assume)
  try { var s = store(); if (s) s.setItem(CANCEL_KEY, String(Date.now())); } catch (e) { /* ignore */ }
  return webManage(lb, nav, { cancel: true });
}

/** Restore purchases made on another phone or before a reinstall. */
export function restorePro(deps) {
  deps = deps || {};
  var iap = deps.iap || getIap();
  return iap.restore().then(function (res) {
    return refreshPro(Object.assign({}, deps, { iap: iap })).then(function (st) { return { ok: res.ok, active: st.active, error: res.error }; });
  });
}

/** Redeem a promo / seat code on the server (needs an account). */
export function redeemCode(code, lb) {
  if (!lb || !lb.redeemProCode) return Promise.resolve({ ok: false, error: 'Codes need an account. Sign in first.' });
  // a code belongs to one real account (a login), never a guest
  if (!hasAccount(lb)) return Promise.resolve({ ok: false, needsAccount: true, error: 'Create a free account first (Friends → Account), so the code is tied to you.' });
  return lb.redeemProCode(code).then(function (r) {
    return refreshPro({ lb: lb }).then(function () { return r; });
  });
}

/** Where to pay on the web (a Stripe payment link), with the player's account id so the payment can be matched. */
export function proWebUrl(userId) {
  var env = (typeof import.meta !== 'undefined' && import.meta.env) || {};
  var base = String(env.VITE_PRO_WEB_URL || '');
  if (!/^https:\/\//.test(base)) return '';
  return userId ? base + (base.indexOf('?') >= 0 ? '&' : '?') + 'client_reference_id=' + encodeURIComponent(userId) : base;
}

/**
 * Can the website take payments through the checkout function? Needs a server (Supabase) and the switch
 * VITE_PRO_WEB_CHECKOUT=1 (set once the Stripe side and the functions in supabase/functions are live).
 */
export function webCheckoutEnabled() {
  var env = (typeof import.meta !== 'undefined' && import.meta.env) || {};
  return String(env.VITE_PRO_WEB_CHECKOUT || '') === '1' && !!env.VITE_SUPABASE_URL && !isNative();
}

/** The plans the website can sell now (real prices from Stripe), in the order the phone paywall shows them: [{id, label, blurb, price, micros, currency, trialDays, period}]. */
export function webPlans(lb) {
  if (!lb || !lb.proFunction) return Promise.resolve({ plans: [], library: null });
  return lb.proFunction('prices').then(function (r) {
    var all = (r && r.plans) || [];
    var cfg = proConfig();
    var plans = all.filter(function (p) { return cfg.plans.indexOf(p.id) >= 0; }).map(function (p) {
      var info = PRO_PLAN_INFO[p.id] || { label: planName(p.id), blurb: '', rank: 9 };
      return Object.assign({}, p, { label: info.label, blurb: info.blurb, rank: info.rank });
    }).sort(function (a, b) { return a.rank - b.rank; });
    return { plans: plans, library: null, error: r && r.error };
  });
}

/** Is this a signed-in player with a real account (not a guest)? Buying needs one, so Pro follows them to every device. */
export function hasAccount(lb) {
  return !!(lb && lb.isAuthenticated && lb.isAuthenticated() && !(lb.isGuest && lb.isGuest()));
}

/** Send the player to Stripe to pay for a plan (or the library). Resolves {ok: false, error} if it could not start; on success the page leaves. */
export function webBuy(productId, lb, nav) {
  if (!lb || !lb.proFunction) return Promise.resolve({ ok: false, error: 'Web payments are not available right now.' });
  if (!lb.isAuthenticated || !lb.isAuthenticated()) return Promise.resolve({ ok: false, needsAccount: true, error: 'Signing in is needed first. Open Friends → Account, then try again.' });
  if (!hasAccount(lb)) return Promise.resolve({ ok: false, needsAccount: true, error: 'Create a free account first (Friends → Account), so Pro stays with you.' });
  return lb.proFunction('checkout', { plan: productId }).then(function (r) {
    if (r && r.url && /^https:\/\//.test(r.url)) { markPaymentPending(); (nav || function (u) { window.location.assign(u); })(r.url); return { ok: true, redirected: true }; }
    return { ok: false, error: (r && r.error) || 'Could not start the payment.' };
  });
}

var _itemsCap = null; // null: not known yet, true: the backend can sell items, false: it cannot (an older deployment)
/** Can real-money items be sold right now? Optimistic until the backend says otherwise. */
export function itemsAvailable() { return FEATURES.lockerItems && _itemsCap !== false; }

/**
 * Ask the payment function whether it can sell Locker items (an older deployment answers "Unknown request" or says its
 * database is not ready). Asked once in a while; the Locker shows "Soon" instead of a price when the answer is no, so
 * nobody is ever offered a purchase that cannot be delivered.
 */
export function probeItems(lb) {
  if (!FEATURES.lockerItems || isNative() || !lb || !lb.proFunction || !hasAccount(lb)) return Promise.resolve(itemsAvailable());
  if (_itemsCap === true) return Promise.resolve(true);
  return lb.proFunction('capabilities').then(function (r) {
    var next = r && r.ok ? r.items === true : (r && /unknown request|not set up|not switched on/i.test(r.error || '') ? false : null);
    if (next !== null && next !== _itemsCap) {
      _itemsCap = next;
      if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:items-capability'));
    }
    return itemsAvailable();
  }).catch(function () { return itemsAvailable(); });
}

/** Tests: forget what was learned about the backend. */
export function resetItemsForTest() { _itemsCap = null; }

/** The price shown on a premium item's button: dollars on the website, the store's own price in the phone apps ('' until it is known). */
export function itemPriceLabel(item) {
  if (!item || !item.premium) return '';
  if (isNative()) { var pr = getIap().price(itemProductId(item.id)); return pr && pr.price ? pr.price : ''; }
  return formatUsd(premiumCents(item.id));
}

/**
 * Buy a premium Locker item with real money. Needs a real account (not a guest), so what is bought stays with the member.
 * On the website the page leaves for Stripe; in the phone apps the store's own sheet opens.
 * Resolves { ok } (website: the page is leaving; apps: the item is theirs), { cancelled } or { ok: false, error }.
 */
export function buyPremiumItem(item, lb, nav) {
  if (!item || !item.premium) return Promise.resolve({ ok: false, error: 'That item is not for sale.' });
  if (!FEATURES.lockerItems) return Promise.resolve({ ok: false, error: 'That item is coming soon. Nothing was charged.' });
  if (!hasAccount(lb)) return Promise.resolve({ ok: false, needsAccount: true, error: 'Create a free account first (Friends → Account), so what you buy stays with you.' });
  if (storage.ownsItem(item.id)) return Promise.resolve({ ok: false, error: 'You already own this item.' });
  if (isNative()) {
    var iap = getIap();
    return iap.order(itemProductId(item.id)).then(function (res) {
      if (!res.ok) return res;
      grantOwnedItems([item.id]);
      return refreshPro({ lb: lb }).then(function () { return { ok: true, owned: true }; });
    });
  }
  if (!lb.proFunction) return Promise.resolve({ ok: false, error: 'Payments are not available right now.' });
  return lb.proFunction('item', { item: item.id, name: item.name }).then(function (r) {
    if (r && r.url && /^https:\/\//.test(r.url)) { markPaymentPending(); (nav || function (u) { window.location.assign(u); })(r.url); return { ok: true, redirected: true }; }
    var msg = (r && r.error) || 'Could not start the payment.';
    if (/unknown request/i.test(msg)) { _itemsCap = false; msg = 'Locker items are not switched on just yet. You have not been charged.'; }
    return { ok: false, error: msg };
  });
}

/** Back from paying for an item: ask until it shows up (and ask Stripe directly if the payment event is slow). Resolves { owned }. */
export function waitForWebItem(lb, itemId, o) {
  o = o || {};
  var tries = o.tries || 10;
  var every = o.every === undefined ? 2500 : o.every;
  var wait = o.wait || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function once(n) {
    return refreshPro({ lb: lb, forceSync: tries - n === 3 }).then(function () {
      var owned = storage.ownsItem(itemId);
      if (owned || n <= 1) return { owned: owned };
      return wait(every).then(function () { return once(n - 1); });
    });
  }
  return once(tries);
}

/** Open Stripe's page for cancelling or changing a web subscription (`cancel`: straight to the cancel step). */
export function webManage(lb, nav, opts) {
  if (!lb || !lb.proFunction) return Promise.resolve({ ok: false, error: 'Not available right now.' });
  return lb.proFunction('portal', opts && opts.cancel ? { cancel: true } : undefined).then(function (r) {
    if (r && r.url && /^https:\/\//.test(r.url)) { (nav || function (u) { window.location.assign(u); })(r.url); return { ok: true }; }
    return { ok: false, error: (r && r.error) || 'Could not open the billing page.' };
  });
}

/**
 * The player just came back from paying (?pro=success). The payment reaches the server a moment later (Stripe tells it),
 * so ask a few times. Resolves the final status; stops as soon as Pro (or the library) shows up.
 */
export function waitForWebPayment(lb, o) {
  o = o || {};
  var tries = o.tries || 10;
  var every = o.every === undefined ? 2500 : o.every;
  var wait = o.wait || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var startedLib = libraryUnlocked();
  function once(n) {
    return refreshPro({ lb: lb, forceSync: tries - n === 3 }).then(function (st) {
      if (st.active || (libraryUnlocked() && !startedLib) || n <= 1) return { active: st.active, library: ownsLibrary(), tries: tries - n + 1 };
      return wait(every).then(function () { return once(n - 1); });
    });
  }
  return once(tries);
}

// ───────────── gates ─────────────

function periodKey(per, now) {
  var d = new Date(now);
  if (per === 'day') return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  if (per === 'week') { var start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)); return 'w' + start.getFullYear() + '-' + (start.getMonth() + 1) + '-' + start.getDate(); }
  return 'all';
}

/**
 * What a feature may do right now. Pure apart from reading the saved counters.
 * @param {string} feature one of GATE_FEATURES
 * @param {{used?: number, now?: number, firstRunAt?: number}} [o] used: a count the caller knows (cards the player has);
 *   otherwise the saved counter for the period is used
 * @returns {{allowed: boolean, mode: 'open'|'limit'|'locked', limit?: number, used?: number, remaining?: number, per?: string}}
 */
export function checkGate(feature, o) {
  o = o || {};
  var open = { allowed: true, mode: 'open' };
  if (!proLive() || GATE_FEATURES.indexOf(feature) < 0) return open;
  var cfg = proConfig();
  var gate = cfg.gates[feature];
  if (!gate) return open;
  if (isPro(o.now)) return open;
  if (feature === 'card_library' && ownsLibrary()) return open;
  var first = o.firstRunAt || (storage && storage.data && storage.data.settings && storage.data.settings.firstRunAt) || 0;
  if (cfg.launchAt && first && first < cfg.launchAt && cfg.grandfather.indexOf(feature) >= 0) return open;
  if (gate === 'locked') return { allowed: false, mode: 'locked' };
  var now = typeof o.now === 'number' ? o.now : Date.now();
  var used = typeof o.used === 'number' ? o.used : ((readJson(USE_KEY, {})[feature] || {}).k === periodKey(gate.per, now) ? (readJson(USE_KEY, {})[feature] || {}).n || 0 : 0);
  return { allowed: used < gate.limit, mode: 'limit', limit: gate.limit, used: used, remaining: Math.max(0, gate.limit - used), per: gate.per };
}

/**
 * The Pro gift: one free item from the Locker, any one (except the premium ones sold for money), once, for anyone who
 * pays for Pro. It is not available during the free trial, and it is used for good once taken.
 * @returns {{eligible: boolean, available: boolean, used: boolean, item: string}}
 */
export function proGiftState(now) {
  var t = typeof now === 'number' ? now : Date.now();
  var p = (storage && storage.data && storage.data.progression) || {};
  var eligible = proLive() && isPro(t) && !proStatus().trial;
  var used = !!p.proGiftItem;
  return { eligible: eligible, available: eligible && !used, used: used, item: p.proGiftItem || '' };
}

/** Count one use of a feature (for "per day / per week" limits). */
export function recordUse(feature, now) {
  if (!proLive()) return;
  var gate = proConfig().gates[feature];
  if (!gate || gate === 'locked' || gate.per === 'total') return;
  var t = typeof now === 'number' ? now : Date.now();
  var all = readJson(USE_KEY, {});
  var k = periodKey(gate.per, t);
  var cur = all[feature] && all[feature].k === k ? all[feature].n : 0;
  all[feature] = { k: k, n: cur + 1 };
  writeJson(USE_KEY, all);
}

var _lastPassive = 0;

/**
 * Ask before doing something that may be Pro-only. Returns true when it may go ahead. When it may not, the paywall is
 * opened (through the "dx:pro-gate" event, which proui.js listens for) and the hit is counted for analytics.
 * @param {string} feature
 * @param {{used?: number, record?: boolean, passive?: boolean, trigger?: string, firstRunAt?: number}} [o]
 *   record: count this as a use when allowed. passive: a gate the player did not choose to hit (a teaser, not a wall):
 *   it reports the hit but opens the paywall at most once in 20 minutes.
 */
export function requireGate(feature, o) {
  o = o || {};
  var g = checkGate(feature, o);
  if (g.allowed) { if (o.record) recordUse(feature); return true; }
  try { track('pro_gate_hit', { feature: feature, mode: g.mode, used: g.used || 0, limit: g.limit || 0 }); } catch (e) { /* ignore */ }
  var now = Date.now();
  if (!o.passive || now - _lastPassive > 20 * 60 * 1000) {
    if (o.passive) _lastPassive = now;
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dx:pro-gate', { detail: { feature: feature, trigger: o.trigger || feature, gate: g } }));
  }
  return false;
}

/** Tests: forget saved counters. */
export function resetProForTest() { var s = store(); if (s) { s.removeItem(CACHE_KEY); s.removeItem(USE_KEY); s.removeItem(DEBUG_KEY); } _lastPassive = 0; }
