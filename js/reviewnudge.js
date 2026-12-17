/**
 * reviewnudge.js — pure calculation for the FSRS review nudge.
 *
 * Plain values in, plain values out: no DOM, no storage, no clock access.
 * Finds the earliest future due time across the player's seen cards and
 * how many cards will be ready at or before that moment (plus any already due).
 *
 * @module reviewnudge
 */

/**
 * The next review nudge: when to fire it, and how many cards will be ready.
 *
 * @param {Object<string, {seen?: number, due?: number}>} cardStats
 * @param {string[]} cardIds the live card ids to consider
 * @param {number} now milliseconds
 * @returns {{at: number, count: number}|null} null when nothing is upcoming
 */
export function nextReviewNudge(cardStats, cardIds, now) {
  if (!cardStats || !cardIds || !cardIds.length) return null;

  var earliestFuture = Infinity;
  var alreadyDue = 0;

  for (var i = 0; i < cardIds.length; i++) {
    var s = cardStats[cardIds[i]];
    if (!s || !s.seen || typeof s.due !== 'number') continue;
    if (s.due <= now) {
      alreadyDue++;
    } else if (s.due < earliestFuture) {
      earliestFuture = s.due;
    }
  }

  // Nothing upcoming and nothing already due: no nudge
  if (earliestFuture === Infinity && alreadyDue === 0) return null;

  // Everything is already due: nudge now (or very soon)
  if (earliestFuture === Infinity) {
    return { at: now + 60000, count: alreadyDue };
  }

  // Count how many cards will be ready at the earliest future due time
  var count = alreadyDue;
  for (var j = 0; j < cardIds.length; j++) {
    var st = cardStats[cardIds[j]];
    if (!st || !st.seen || typeof st.due !== 'number') continue;
    if (st.due > now && st.due <= earliestFuture) count++;
  }

  return { at: earliestFuture, count: count };
}

/**
 * The notification body for the nudge.
 * @param {number} count
 * @returns {string}
 */
export function nudgeBody(count) {
  var n = Math.max(1, Math.floor(Number(count) || 1));
  return 'You have ' + n + (n === 1 ? ' card' : ' cards') + ' ready for review.';
}
