// @vitest-environment node
//
// Pure calculations for the FSRS review nudge (js/reviewnudge.js).

import { describe, it, expect } from 'vitest';
import { nextReviewNudge, nudgeBody } from '../../js/reviewnudge.js';

var DAY = 86400000;

describe('nextReviewNudge', function () {
  it('returns null when there are no cards', function () {
    expect(nextReviewNudge({}, [], 1000)).toBeNull();
    expect(nextReviewNudge(null, null, 1000)).toBeNull();
  });

  it('returns null when no cards are seen', function () {
    expect(nextReviewNudge({ a: { seen: 0 } }, ['a'], 1000)).toBeNull();
  });

  it('returns null when no cards have a due time', function () {
    expect(nextReviewNudge({ a: { seen: 3 } }, ['a'], 1000)).toBeNull();
  });

  it('finds the earliest future due time and counts cards ready at that moment', function () {
    var now = 1000000;
    var stats = {
      a: { seen: 3, due: now + DAY },
      b: { seen: 3, due: now + DAY },
      c: { seen: 3, due: now + 2 * DAY }
    };
    var result = nextReviewNudge(stats, ['a', 'b', 'c'], now);
    expect(result.at).toBe(now + DAY);
    expect(result.count).toBe(2); // a and b are due at the earliest time
  });

  it('includes already-due cards in the count', function () {
    var now = 1000000;
    var stats = {
      a: { seen: 3, due: now - 100 },  // already due
      b: { seen: 3, due: now + DAY }
    };
    var result = nextReviewNudge(stats, ['a', 'b'], now);
    expect(result.at).toBe(now + DAY);
    expect(result.count).toBe(2); // a (already due) + b (becoming due)
  });

  it('when everything is already due, schedules soon with the full count', function () {
    var now = 1000000;
    var stats = {
      a: { seen: 3, due: now - 500 },
      b: { seen: 3, due: now - 100 }
    };
    var result = nextReviewNudge(stats, ['a', 'b'], now);
    expect(result.at).toBe(now + 60000);
    expect(result.count).toBe(2);
  });

  it('ignores card ids not in the stats', function () {
    var now = 1000000;
    var stats = { a: { seen: 3, due: now + DAY } };
    var result = nextReviewNudge(stats, ['a', 'missing'], now);
    expect(result.count).toBe(1);
  });
});

describe('nudgeBody', function () {
  it('uses the plan copy with the count', function () {
    expect(nudgeBody(1)).toBe('You have 1 card ready for review.');
    expect(nudgeBody(5)).toBe('You have 5 cards ready for review.');
    expect(nudgeBody(0)).toBe('You have 1 card ready for review.'); // floor to 1
  });
});
