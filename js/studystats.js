/**
 * studystats.js — pure calculations for the accuracy trend and topic health map.
 *
 * Plain values in, plain values out: no DOM, no storage, no clock access. Tested directly
 * in tests/unit/studystats.test.js, in the same style as js/studyplan.js.
 */

import { currentRetrievability } from './fsrs.js';

var DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Daily accuracy for the last `days` calendar days ending today.
 * A day with zero answers is null (a gap, never zero percent).
 * A day with answers below `minForConfident` is { pct, thin: true }.
 * @param {Object<string, number>} dailyCounts date key -> cards answered
 * @param {Object<string, number>} dailyCorrect date key -> cards correct
 * @param {number} days how many days to look back (7 or 30)
 * @param {number} minForConfident MIN_ANSWERS_FOR_STATS
 * @param {Date} [today]
 * @returns {Array<{key: string, pct: number, count: number, thin: boolean}|null>} newest last
 */
export function dailyAccuracyTrend(dailyCounts, dailyCorrect, days, minForConfident, today) {
  var d = today ? new Date(today) : new Date();
  d.setHours(12, 0, 0, 0);
  var out = [];
  for (var i = days - 1; i >= 0; i--) {
    var t = new Date(d.getTime() - i * DAY_MS);
    var key = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
    var total = (dailyCounts && dailyCounts[key]) || 0;
    var correct = (dailyCorrect && dailyCorrect[key]) || 0;
    if (total <= 0) { out.push(null); continue; }
    var pct = Math.round(correct / total * 100);
    out.push({ key: key, pct: pct, count: total, thin: total < minForConfident });
  }
  return out;
}

/**
 * Short day label for the trend chart (e.g. "Mon", "12/5").
 * @param {string} key 'YYYY-MM-DD'
 * @returns {string}
 */
export function trendDayLabel(key) {
  var parts = key.split('-');
  return Number(parts[1]) + '/' + Number(parts[2]);
}

/**
 * Per subject FSRS health for the topic heat map.
 *
 * Each subject's state is derived from its seen cards in the live set:
 *   Strong (green):  avg retrievability >= 0.8 AND <= 20% of seen cards overdue
 *   Due (yellow):    avg retrievability >= 0.5 but < 0.8, OR > 20% but <= 50% overdue
 *   Overdue (red):   avg retrievability < 0.5, OR > 50% overdue
 *   No data:         fewer than 2 seen cards — grey, no state
 *
 * @param {object[]} cards the live card set (each has .id and .subj)
 * @param {Object<string, object>} cardStats { [id]: { seen, correct, wrong, stability, difficulty, lastReview, due } }
 * @param {number} now
 * @returns {Array<{subject: string, state: 'strong'|'due'|'overdue'|'nodata', avgR: number, seenCount: number, overdueCount: number, totalCards: number}>}
 */
export function subjectHealth(cards, cardStats, now) {
  var bySubj = {};
  cards.forEach(function (c) {
    if (!bySubj[c.subj]) bySubj[c.subj] = { total: 0, seen: [], overdue: 0, rSum: 0, rCount: 0 };
    var b = bySubj[c.subj];
    b.total++;
    var st = cardStats[c.id];
    if (!st || !st.seen) return;
    b.seen.push(st);
    var r = currentRetrievability(st, now);
    if (r > 0) { b.rSum += r; b.rCount++; }
    if (typeof st.due === 'number' && st.due <= now) b.overdue++;
  });
  var subjects = Object.keys(bySubj).sort();
  return subjects.map(function (subj) {
    var b = bySubj[subj];
    if (b.seen.length < 2) return { subject: subj, state: 'nodata', avgR: 0, seenCount: b.seen.length, overdueCount: b.overdue, totalCards: b.total };
    var avgR = b.rCount > 0 ? b.rSum / b.rCount : 0;
    var overdueFrac = b.seen.length > 0 ? b.overdue / b.seen.length : 0;
    var state;
    if (avgR < 0.5 || overdueFrac > 0.5) state = 'overdue';
    else if (avgR >= 0.8 && overdueFrac <= 0.2) state = 'strong';
    else state = 'due';
    return { subject: subj, state: state, avgR: avgR, seenCount: b.seen.length, overdueCount: b.overdue, totalCards: b.total };
  });
}

/**
 * The subjects with the lowest FSRS retention, for the "Review weak topics" shortcut.
 *
 * Reuses subjectHealth rather than duplicating its rules. A subject whose state is
 * 'nodata' (fewer than 2 seen cards) has no retention estimate and is never picked.
 * Returns up to `count` subjects, lowest avgR first. Ties are broken by subject name
 * (ascending) so tests are deterministic.
 *
 * @param {object[]} cards the live card set
 * @param {Object<string, object>} cardStats
 * @param {number} now
 * @param {number} [count] how many to return (default 3)
 * @returns {string[]} subject names, lowest retention first
 */
export function weakTopics(cards, cardStats, now, count) {
  var n = (typeof count === 'number' && count > 0) ? count : 3;
  var health;
  try {
    health = subjectHealth(cards, cardStats, now);
  } catch (e) {
    return [];
  }
  if (!health || !health.length) return [];
  var eligible = health.filter(function (h) { return h.state !== 'nodata'; });
  eligible.sort(function (a, b) {
    if (a.avgR !== b.avgR) return a.avgR - b.avgR;
    return a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0;
  });
  return eligible.slice(0, n).map(function (h) { return h.subject; });
}

/**
 * Totals for the live card set.
 * @param {object[]} cards
 * @param {Object<string, object>} cardStats
 * @returns {{seen: number, remaining: number, mastered: number, total: number}}
 */
export function cardTotals(cards, cardStats) {
  var seen = 0;
  var mastered = 0;
  cards.forEach(function (c) {
    var st = cardStats[c.id];
    if (st && st.seen) {
      seen++;
      if (st.seen >= 3 && st.correct / st.seen >= 0.8) mastered++;
    }
  });
  return { seen: seen, remaining: cards.length - seen, mastered: mastered, total: cards.length };
}

/**
 * FSRS estimated retention for subjects touched in a session.
 *
 * Retention for a subject = the average currentRetrievability of that subject's
 * seen cards touched in the session that have been reviewed before (stability > 0
 * and lastReview set). Cards never reviewed are excluded. If no reviewed cards
 * exist for a subject, it is omitted.
 *
 * @param {Array<{card: {id: string, subj: string}}>} runCards the session's cards (each has .card.id and .card.subj)
 * @param {Object<string, object>} cardStats
 * @param {number} now
 * @returns {Array<{subject: string, retention: number}>} sorted by retention ascending (weakest first)
 */
export function sessionRetention(runCards, cardStats, now) {
  var bySubj = {};
  var seen = {};
  (runCards || []).forEach(function (r) {
    if (!r || !r.card) return;
    var id = r.card.id;
    var subj = r.card.subj;
    if (!subj || seen[id]) return;
    seen[id] = true;
    var st = cardStats[id];
    if (!st || !(st.stability > 0) || !st.lastReview) return;
    var ret = currentRetrievability(st, now);
    if (!bySubj[subj]) bySubj[subj] = { sum: 0, n: 0 };
    bySubj[subj].sum += ret;
    bySubj[subj].n++;
  });
  return Object.keys(bySubj).map(function (subj) {
    return { subject: subj, retention: bySubj[subj].sum / bySubj[subj].n };
  }).sort(function (a, b) { return a.retention - b.retention; });
}
