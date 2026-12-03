/**
 * pushshare.js — Dx Dash's push and share surfaces, built on the foundation client
 * in js/pushshare/ (the fleet's shared push, share, local notification and card
 * primitives) and the server side in database/pushshare.sql.
 *
 * What lives here, and the rules it follows (settled plan section 2.3):
 * - The spoiler free result grid: a plain text summary of a run (one square per
 *   case, in run order, plus the final score) with the player's referral link
 *   appended. It never names a case, a clue, or an answer.
 * - Result cards and milestone cards: rendered on device by the foundation card
 *   rasterizer and shared through the native share sheet, only when the player
 *   taps. A case result card names the diagnosis the PLAYER picked and whether
 *   it landed; it never prints the answer key (for a missed case, the card shows
 *   the wrong pick, not the right answer).
 * - Server held friend challenges (database/pushshare.sql): the link carries an
 *   unguessable token, resolving it yields the seed and card ids only, and the
 *   creator's result is handed out only after the recipient plays, for the side
 *   by side comparison. The hash links in challenge.js remain the signed out
 *   and offline path.
 * - Push preferences for the two opt in categories (both off by default), the
 *   study digest local reminder (due review cases, at most one a day), and the
 *   in app inbox client. Banned by the plan and absent here: streak guilt,
 *   falling behind language, new case blasts, Pro discount pushes, leaderboard
 *   rank drop alerts.
 *
 * `rpc` below is any function (name, args) that resolves to the function's jsonb
 * answer — leaderboard._rpc fits (its { success, data, error } wrapper is
 * unwrapped here), exactly as in referral.js.
 */

import { renderCardPng } from './pushshare/cards.js';
import { shareBlobFile, shareText } from './pushshare/share.js';
import { scheduleLocal, cancelLocal } from './pushshare/localnotifications.js';
import { registerPush, supabaseDeviceTokenWriter } from './pushshare/push.js';
import { nextReminderTime } from './reminders.js';

export var PUSH_APP_ID = 'dxdash';
export var CATEGORY_CHALLENGES = 'challenge.received';
export var CATEGORY_REWARDS = 'referral.credited';
export var CHALLENGE_ROUTE = '/dx';
export var STUDY_DIGEST_NOTIFICATION_ID = 4102; // reminders.js owns 4101

/** The two opt in push categories, in the order Settings shows them. Both default off. */
export var PUSH_CATEGORIES = [
  {
    category: CATEGORY_CHALLENGES,
    label: '⚔ Challenge notifications',
    desc: 'A push when a friend challenges you to a run. Off unless you turn it on.'
  },
  {
    category: CATEGORY_REWARDS,
    label: '🎁 Reward notifications',
    desc: 'A push when a referral reward lands in your account. The reward itself always shows in your inbox either way. Off unless you turn it on.'
  }
];

// ---------------------------------------------------------------------
// The spoiler free result grid (plain text)
// ---------------------------------------------------------------------

/**
 * One square per case, in run order, five to a row: green for a case the player
 * got, red for a miss. Nothing about the cases themselves is in here.
 * @param {{ok?: boolean}[]} runCards
 * @returns {string}
 */
export function resultGridSquares(runCards) {
  var squares = (runCards || []).map(function (r) { return r && r.ok ? '🟩' : '🟥'; });
  var rows = [];
  for (var i = 0; i < squares.length; i += 5) rows.push(squares.slice(i, i + 5).join(''));
  return rows.join('\n');
}

/**
 * The shareable text of a run: mode, the grid, the final score, and the player's
 * referral link appended. Never a case name, a clue, or an answer.
 * @param {{ok?: boolean}[]} runCards the run's encounters, in order
 * @param {{modeLabel?: string, score?: number, correct?: number, wrong?: number}} summary
 * @param {string} [referralUrl] the player's referral link, appended when given
 * @returns {string}
 */
export function resultGridText(runCards, summary, referralUrl) {
  var s = summary || {};
  var correct = Math.max(0, Math.floor(s.correct || 0));
  var wrong = Math.max(0, Math.floor(s.wrong || 0));
  var total = correct + wrong;
  var lines = [
    '⚡ Dx Dash' + (s.modeLabel ? ' — ' + s.modeLabel : ''),
    resultGridSquares(runCards),
    '✅ ' + correct + '/' + total + '  🏆 Score: ' + Math.max(0, Math.floor(s.score || 0)).toLocaleString()
  ];
  if (referralUrl) lines.push('', 'Play Dx Dash with me: ' + referralUrl);
  return lines.join('\n');
}

// ---------------------------------------------------------------------
// Cards (rendered on device by the foundation rasterizer)
// ---------------------------------------------------------------------

var CARD_BG = ['#1b0a45', '#3a0f7a', '#0a3a6b']; // the app share card's gradient

/** The difficulty a run was played at, in the app's own terms: its speed. */
export function difficultyLabel(speed) {
  var s = Number(speed);
  if (!isFinite(s) || s <= 0) s = 1;
  return 'Speed ' + (Math.round(s * 100) / 100) + '×';
}

/**
 * The card spec for one completed case. Names the diagnosis the player picked
 * (encounter.choice) and whether it landed; for a missed case that is the wrong
 * pick, never the right answer. Falls back to the case's own name only when the
 * player got it (their pick and the answer are the same then, and it is their
 * own result they are sharing).
 * @param {{card?: {subj?: string, ans?: string}, ok?: boolean, choice?: string, scoreAwarded?: number}} encounter
 * @param {{speed?: number}} [opts]
 * @returns {object} a cards.js CardSpec
 */
export function caseResultCardSpec(encounter, opts) {
  var e = encounter || {};
  var card = e.card || {};
  var o = opts || {};
  var diagnosis = e.choice || (e.ok ? card.ans : '') || 'No diagnosis locked in';
  return {
    width: 540,
    height: 675,
    background: CARD_BG,
    paddingX: 44,
    firstLineY: 92,
    lines: [
      { text: '⚡ Dx Dash', font: '700 30px Fredoka, sans-serif', color: '#18ffff' },
      { text: 'CASE RESULT', font: '800 44px Fredoka, sans-serif', color: '#ffffff', gapBefore: 26 },
      { text: diagnosis, font: '800 40px Fredoka, sans-serif', color: '#ffd94d', gapBefore: 44 },
      { text: e.ok ? '✅ Diagnosed' : '❌ Missed', font: '700 34px Fredoka, sans-serif', color: e.ok ? '#4dff88' : '#ff5d7a', gapBefore: 20 },
      { text: 'Subject: ' + (card.subj || 'Mixed'), font: '600 28px Fredoka, sans-serif', color: '#cfc4ff', gapBefore: 30 },
      { text: 'Difficulty: ' + difficultyLabel(o.speed), font: '600 28px Fredoka, sans-serif', color: '#cfc4ff', gapBefore: 8 },
      { text: 'Score: +' + Math.max(0, Math.floor(e.scoreAwarded || 0)).toLocaleString(), font: '800 36px Fredoka, sans-serif', color: '#ffffff', gapBefore: 30 }
    ]
  };
}

/**
 * The card spec for a milestone the player crossed (sharing.js owns the numbers:
 * CARD_MILESTONES for cards met, DAY_MILESTONES for study days).
 * @param {'cards'|'days'} kind
 * @param {number} value the milestone reached
 * @returns {object} a cards.js CardSpec
 */
export function milestoneCardSpec(kind, value) {
  var v = Math.max(0, Math.floor(value || 0)).toLocaleString();
  var what = kind === 'days' ? v + ' days of studying' : v + ' cards met';
  return {
    width: 540,
    height: 675,
    background: CARD_BG,
    paddingX: 44,
    firstLineY: 92,
    lines: [
      { text: '⚡ Dx Dash', font: '700 30px Fredoka, sans-serif', color: '#18ffff' },
      { text: '🎓 MILESTONE', font: '800 44px Fredoka, sans-serif', color: '#ffffff', gapBefore: 26 },
      { text: what, font: '800 40px Fredoka, sans-serif', color: '#ffd94d', gapBefore: 44 },
      { text: 'Every case met is one more pattern recognised.', font: '600 26px Fredoka, sans-serif', color: '#cfc4ff', gapBefore: 30 }
    ]
  };
}

function blobToBase64(blob) {
  return new Promise(function (resolve, reject) {
    var r = new FileReader();
    r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
    r.onerror = function () { reject(r.error); };
    r.readAsDataURL(blob);
  });
}

/** Write a card PNG to the app cache and return its URI, for the native share sheet. */
export async function writeCardTempFile(blob, fileName) {
  var fs = await import('@capacitor/filesystem');
  var data = await blobToBase64(blob);
  var res = await fs.Filesystem.writeFile({
    path: fileName,
    data: data,
    directory: fs.Directory ? fs.Directory.Cache : 'CACHE'
  });
  return res.uri;
}

/**
 * Render a case result card and open the share sheet with it. Only ever called
 * from a tap. Resolves to the channel used ('native' | 'clipboard' | 'failed').
 */
export function shareCaseResultCard(encounter, opts) {
  return renderCardPng(caseResultCardSpec(encounter, opts)).then(function (blob) {
    return shareBlobFile(blob, 'dx-dash-case-result.png', {
      title: 'Dx Dash case result',
      text: 'My Dx Dash case result'
    });
  });
}

/** Render a milestone card and open the share sheet with it. Only ever called from a tap. */
export function shareMilestoneCard(kind, value) {
  return renderCardPng(milestoneCardSpec(kind, value)).then(function (blob) {
    return shareBlobFile(blob, 'dx-dash-milestone.png', {
      title: 'Dx Dash milestone',
      text: 'My Dx Dash milestone'
    });
  });
}

// ---------------------------------------------------------------------
// Server held challenges (database/pushshare.sql)
// ---------------------------------------------------------------------

var SERVER_TOKEN = /^[0-9a-f]{40}$/;

/** Is this a server challenge token (40 lower case hex characters)? */
export function isServerChallengeToken(s) {
  return typeof s === 'string' && SERVER_TOKEN.test(s);
}

/** The shareable URL for a server challenge: the app's /dx landing plus the token. */
export function serverChallengeUrl(base, token) {
  var clean = String(base || '').split('#')[0].split('?')[0].replace(/\/+$/, '');
  return clean + CHALLENGE_ROUTE + '?c=' + token;
}

/** Read a server challenge token out of a URL search string like "?c=abc…", or null. */
export function parseServerChallengeToken(search) {
  var m = /[?&]c=([0-9a-f]{40})(?:&|$)/.exec(String(search || ''));
  return m ? m[1] : null;
}

/** Unwrap a leaderboard._rpc answer ({ success, data, error }) into the jsonb itself. */
function rpcData(res) {
  if (!res || typeof res !== 'object') return null;
  if (!('ok' in res) && ('success' in res || 'data' in res)) {
    return res.success === false ? { failed: true, error: res.error } : res.data;
  }
  return res;
}

/**
 * The result a challenge record may carry: the same whitelist the server keeps
 * (dx_clean_result), applied here too so nothing else ever leaves the device.
 */
export function challengeResultFor(summary, name) {
  var s = summary || {};
  var num = function (v, cap) { return Math.min(Math.max(0, Math.floor(Number(v) || 0)), cap); };
  return {
    name: String(name || '').slice(0, 30),
    score: num(s.score, 10000000),
    correct: num(s.correct, 100000),
    wrong: num(s.wrong, 100000),
    bestStreak: num(s.bestStreak, 100000)
  };
}

/**
 * Hold a finished run as a server challenge and get its token back.
 * @param {(name: string, args: object) => Promise<*>} rpc
 * @param {{seed: number, n: number, ids?: string[]|null, summary: object, name?: string,
 *          recipientId?: string|null}} input recipientId directs the challenge at one
 *   friend (they are pushed only if they opted in; the server checks).
 * @returns {Promise<{ok: boolean, token?: string, error?: string}>}
 */
export function createServerChallenge(rpc, input) {
  if (typeof rpc !== 'function') return Promise.resolve({ ok: false, error: 'Challenges need an account. Sign in first.' });
  var args = {
    p_seed: input.seed,
    p_n: input.n,
    p_card_ids: input.ids || null,
    p_result: challengeResultFor(input.summary, input.name),
    p_recipient: input.recipientId || null
  };
  return Promise.resolve().then(function () { return rpc('create_challenge', args); }).then(function (res) {
    var d = rpcData(res);
    if (!d || d.failed || !d.ok || !isServerChallengeToken(d.token)) {
      return { ok: false, error: (d && d.error) || 'Could not create that challenge.' };
    }
    return { ok: true, token: d.token };
  }).catch(function () { return { ok: false, error: 'Could not create that challenge.' }; });
}

/**
 * Resolve a server challenge token into the shape the challenge banner already
 * understands ({ seed, n, from, score, ids }) plus the token itself. The payload
 * is the seed and the card ids only: no result, no answers (the server enforces
 * this; the whitelist below is the second lock).
 * @returns {Promise<{ok: boolean, challenge?: object, error?: string}>}
 */
export function resolveServerChallenge(rpc, token) {
  if (typeof rpc !== 'function' || !isServerChallengeToken(token)) {
    return Promise.resolve({ ok: false, error: 'That challenge is not available any more.' });
  }
  return Promise.resolve().then(function () { return rpc('get_challenge', { p_token: token }); }).then(function (res) {
    var d = rpcData(res);
    if (!d || d.failed || !d.ok) return { ok: false, error: (d && d.error) || 'That challenge is not available any more.' };
    return {
      ok: true,
      challenge: {
        seed: d.seed,
        n: d.n,
        from: typeof d.from === 'string' ? d.from : '',
        score: null, // the creator's score is revealed only after the recipient plays
        ids: Array.isArray(d.card_ids) ? d.card_ids : null,
        serverToken: token,
        completed: !!d.completed
      }
    };
  }).catch(function () { return { ok: false, error: 'That challenge is not available any more.' }; });
}

/**
 * Finish a server challenge: send the recipient's result and get the side by
 * side comparison back.
 * @returns {Promise<{ok: boolean, creator?: object, recipient?: object, from?: string, error?: string}>}
 */
export function completeServerChallenge(rpc, token, summary, name) {
  if (typeof rpc !== 'function' || !isServerChallengeToken(token)) {
    return Promise.resolve({ ok: false, error: 'That challenge is not available any more.' });
  }
  var args = { p_token: token, p_result: challengeResultFor(summary, name) };
  return Promise.resolve().then(function () { return rpc('complete_challenge', args); }).then(function (res) {
    var d = rpcData(res);
    if (!d || d.failed || !d.ok) return { ok: false, error: (d && d.error) || 'Could not save your result.' };
    return { ok: true, creator: d.creator, recipient: d.recipient, from: d.from || '' };
  }).catch(function () { return { ok: false, error: 'Could not save your result.' }; });
}

/**
 * The comparison as rows for the side by side view, plus the verdict line.
 * @param {object} creator the creator's cleaned result
 * @param {object} recipient the recipient's cleaned result
 * @param {string} fromName the creator's display name
 * @returns {{rows: {label: string, creator: string, recipient: string}[], verdict: string}}
 */
export function comparisonRows(creator, recipient, fromName) {
  var c = creator || {};
  var r = recipient || {};
  var name = String(fromName || c.name || 'Your friend');
  var fmt = function (v) { return Math.max(0, Math.floor(Number(v) || 0)).toLocaleString(); };
  var acc = function (x) {
    var t = (Number(x.correct) || 0) + (Number(x.wrong) || 0);
    return t > 0 ? Math.round((Number(x.correct) || 0) / t * 100) + '%' : '—';
  };
  var diff = (Number(r.score) || 0) - (Number(c.score) || 0);
  var verdict = diff > 0
    ? 'You beat ' + name + ' by ' + fmt(diff) + '!'
    : diff < 0
      ? name + ' wins by ' + fmt(-diff) + '.'
      : 'A perfect tie with ' + name + '!';
  return {
    rows: [
      { label: 'Score', creator: fmt(c.score), recipient: fmt(r.score) },
      { label: 'Correct', creator: fmt(c.correct), recipient: fmt(r.correct) },
      { label: 'Accuracy', creator: acc(c), recipient: acc(r) },
      { label: 'Best streak', creator: fmt(c.bestStreak), recipient: fmt(r.bestStreak) }
    ],
    verdict: verdict
  };
}

// ---------------------------------------------------------------------
// Push preferences (public.notification_preferences, the foundation table)
// ---------------------------------------------------------------------

function prefDefaults() {
  var out = {};
  PUSH_CATEGORIES.forEach(function (c) { out[c.category] = false; });
  return out;
}

/**
 * Read the player's push preferences for Dx Dash. A missing row means the
 * category default, which is off for both categories here.
 * @param {{from: Function}} client a supabase-js client (leaderboard.getClient())
 * @param {string} userId
 * @returns {Promise<Object<string, boolean>>}
 */
export function getPushPreferences(client, userId) {
  if (!client || !userId) return Promise.resolve(prefDefaults());
  return client
    .from('notification_preferences')
    .select('category, enabled')
    .eq('user_id', userId)
    .eq('app_id', PUSH_APP_ID)
    .then(function (res) {
      var out = prefDefaults();
      if (res.error || !Array.isArray(res.data)) return out;
      res.data.forEach(function (row) {
        if (row && typeof row.category === 'string' && row.category in out) {
          out[row.category] = !!row.enabled;
        }
      });
      return out;
    })
    .catch(function () { return prefDefaults(); });
}

/**
 * Write one category's preference. The dispatcher and the producers both read
 * this table; it is the single source of truth for opt in.
 * @returns {Promise<boolean>} true when the write landed
 */
export function setPushPreference(client, userId, category, enabled) {
  if (!client || !userId) return Promise.resolve(false);
  if (!PUSH_CATEGORIES.some(function (c) { return c.category === category; })) {
    return Promise.resolve(false);
  }
  return client
    .from('notification_preferences')
    .upsert(
      {
        user_id: userId,
        app_id: PUSH_APP_ID,
        category: category,
        enabled: !!enabled,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'user_id,app_id,category' }
    )
    .then(function (res) { return !res.error; })
    .catch(function () { return false; });
}

/**
 * Register this device for Dx Dash push (foundation registerPush, wired to the
 * leaderboard's client and user). Called in context, never at cold start: the
 * Settings toggles call it when a category is first turned on.
 * @param {{getClient: Function, getUserId: Function}} leaderboard
 * @returns {Promise<object|null>} the registration, or null when push is unavailable
 */
export function registerDxPush(leaderboard) {
  var client = leaderboard && leaderboard.getClient ? leaderboard.getClient() : null;
  if (!client) return Promise.resolve(null);
  return registerPush(PUSH_APP_ID, {
    getUserId: function () { return Promise.resolve(leaderboard.getUserId()); },
    writeToken: supabaseDeviceTokenWriter(client)
  }).catch(function () { return null; });
}

// ---------------------------------------------------------------------
// The study digest: one local reminder a day, only when review is due
// ---------------------------------------------------------------------

/** The digest's words: a plain count of what is due. Empty when nothing is due. */
export function studyDigestBody(dueCount) {
  var n = Math.max(0, Math.floor(Number(dueCount) || 0));
  if (n === 0) return '';
  return n + (n === 1 ? ' case is' : ' cases are') + ' due for review.';
}

/**
 * Keep the study digest scheduled (or not). At most one notification a day, at
 * the player's chosen hour, and only on days when something is actually due:
 * when nothing is due, nothing is scheduled. Off by default; the caller passes
 * the stored setting. Copy is a plain count — no streak, no falling behind.
 * @param {{enabled: boolean, hour: number, dueCount: number, now?: number}} s
 */
export function syncStudyDigest(s) {
  var body = s && s.enabled ? studyDigestBody(s.dueCount) : '';
  if (!body) return cancelLocal([STUDY_DIGEST_NOTIFICATION_ID]).catch(function () {});
  var at = nextReminderTime(s.now || Date.now(), s.hour, false);
  return scheduleLocal({
    id: STUDY_DIGEST_NOTIFICATION_ID,
    title: 'Dx Dash',
    body: body,
    at: at,
    data: { route: '/study' }
  }).catch(function () { /* a reminder that cannot be scheduled must never break the app */ });
}

// ---------------------------------------------------------------------
// The inbox (database/pushshare.sql)
// ---------------------------------------------------------------------

/**
 * My inbox entries, newest first.
 * @param {(name: string, args: object) => Promise<*>} rpc
 * @returns {Promise<{ok: boolean, entries: object[], error?: string}>}
 */
export function fetchInbox(rpc) {
  if (typeof rpc !== 'function') return Promise.resolve({ ok: false, entries: [], error: 'Sign in first.' });
  return Promise.resolve().then(function () { return rpc('my_inbox', { p_limit: 30 }); }).then(function (res) {
    var d = rpcData(res);
    if (!d || d.failed || !d.ok) return { ok: false, entries: [], error: (d && d.error) || 'Could not load your inbox.' };
    return { ok: true, entries: Array.isArray(d.entries) ? d.entries : [] };
  }).catch(function () { return { ok: false, entries: [], error: 'Could not load your inbox.' }; });
}

/** Mark one inbox entry read. Resolves true when it landed. */
export function markInboxRead(rpc, id) {
  if (typeof rpc !== 'function' || !id) return Promise.resolve(false);
  return Promise.resolve().then(function () { return rpc('mark_inbox_read', { p_id: id }); }).then(function (res) {
    var d = rpcData(res);
    return !!(d && !d.failed && d.ok);
  }).catch(function () { return false; });
}

/** Share the spoiler free result grid through the foundation share helper. */
export function shareResultGrid(runCards, summary, referralUrl) {
  return shareText({
    title: 'Dx Dash results',
    text: resultGridText(runCards, summary, referralUrl),
    dialogTitle: 'Share your results'
  });
}
