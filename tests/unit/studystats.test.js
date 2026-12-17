// @vitest-environment node
//
// Pure calculations for the accuracy trend and topic health map (js/studystats.js).

import { describe, it, expect } from 'vitest';
import { dailyAccuracyTrend, subjectHealth, cardTotals, sessionRetention, weakTopics } from '../../js/studystats.js';

var DAY = 86400000;

describe('dailyAccuracyTrend', function () {
  it('returns null for days with no answers', function () {
    var trend = dailyAccuracyTrend({}, {}, 7, 10);
    expect(trend).toHaveLength(7);
    expect(trend.every(function (d) { return d === null; })).toBe(true);
  });

  it('computes pct and marks thin days', function () {
    var today = new Date();
    today.setHours(12, 0, 0, 0);
    var key = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    var counts = {}; counts[key] = 5;
    var correct = {}; correct[key] = 4;
    var trend = dailyAccuracyTrend(counts, correct, 7, 10, today);
    var last = trend[trend.length - 1];
    expect(last).not.toBeNull();
    expect(last.pct).toBe(80);
    expect(last.thin).toBe(true); // 5 < 10
    expect(last.count).toBe(5);
  });

  it('marks confident days as not thin', function () {
    var today = new Date();
    today.setHours(12, 0, 0, 0);
    var key = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    var counts = {}; counts[key] = 20;
    var correct = {}; correct[key] = 15;
    var trend = dailyAccuracyTrend(counts, correct, 7, 10, today);
    expect(trend[trend.length - 1].thin).toBe(false);
    expect(trend[trend.length - 1].pct).toBe(75);
  });
});

describe('subjectHealth', function () {
  var now = Date.now();

  it('returns nodata for subjects with fewer than 2 seen cards', function () {
    var cards = [{ id: 'a', subj: 'Cardiology' }];
    var stats = { a: { seen: 1, correct: 1, wrong: 0, stability: 5, lastReview: now - DAY, due: now + DAY } };
    var health = subjectHealth(cards, stats, now);
    expect(health[0].state).toBe('nodata');
  });

  it('classifies strong when avg retrievability >= 0.8 and few overdue', function () {
    var cards = [{ id: 'a', subj: 'S' }, { id: 'b', subj: 'S' }, { id: 'c', subj: 'S' }];
    var stats = {
      a: { seen: 3, correct: 3, wrong: 0, stability: 30, lastReview: now - DAY, due: now + 10 * DAY },
      b: { seen: 3, correct: 3, wrong: 0, stability: 30, lastReview: now - DAY, due: now + 10 * DAY },
      c: { seen: 3, correct: 3, wrong: 0, stability: 30, lastReview: now - DAY, due: now + 10 * DAY }
    };
    var health = subjectHealth(cards, stats, now);
    expect(health[0].state).toBe('strong');
  });

  it('classifies overdue when avg retrievability < 0.5', function () {
    var cards = [{ id: 'a', subj: 'S' }, { id: 'b', subj: 'S' }];
    var stats = {
      a: { seen: 3, correct: 2, wrong: 1, stability: 1, lastReview: now - 60 * DAY, due: now - 50 * DAY },
      b: { seen: 3, correct: 2, wrong: 1, stability: 1, lastReview: now - 60 * DAY, due: now - 50 * DAY }
    };
    var health = subjectHealth(cards, stats, now);
    expect(health[0].state).toBe('overdue');
  });
});

describe('cardTotals', function () {
  it('counts seen, remaining and mastered', function () {
    var cards = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    var stats = {
      a: { seen: 5, correct: 5, wrong: 0 },
      b: { seen: 2, correct: 2, wrong: 0 }
    };
    var t = cardTotals(cards, stats);
    expect(t.total).toBe(3);
    expect(t.seen).toBe(2);
    expect(t.remaining).toBe(1);
    expect(t.mastered).toBe(1); // a: seen >= 3 and 100% correct
  });
});

describe('sessionRetention', function () {
  var now = Date.now();

  it('computes average retrievability per subject for touched cards', function () {
    var runCards = [
      { card: { id: 'a', subj: 'Cardiology' } },
      { card: { id: 'b', subj: 'Cardiology' } },
      { card: { id: 'c', subj: 'Neuro' } }
    ];
    var stats = {
      a: { seen: 3, stability: 10, lastReview: now - DAY, due: now + 5 * DAY },
      b: { seen: 3, stability: 10, lastReview: now - DAY, due: now + 5 * DAY },
      c: { seen: 3, stability: 10, lastReview: now - DAY, due: now + 5 * DAY }
    };
    var ret = sessionRetention(runCards, stats, now);
    expect(ret.length).toBe(2);
    ret.forEach(function (r) {
      expect(r.retention).toBeGreaterThan(0.5);
      expect(r.retention).toBeLessThanOrEqual(1);
    });
  });

  it('excludes cards with no FSRS state', function () {
    var runCards = [{ card: { id: 'x', subj: 'S' } }];
    var ret = sessionRetention(runCards, {}, now);
    expect(ret.length).toBe(0);
  });

  it('deduplicates cards by id', function () {
    var runCards = [
      { card: { id: 'a', subj: 'S' } },
      { card: { id: 'a', subj: 'S' } }
    ];
    var stats = { a: { seen: 3, stability: 10, lastReview: now - DAY, due: now + 5 * DAY } };
    var ret = sessionRetention(runCards, stats, now);
    expect(ret.length).toBe(1);
  });
});

describe('weakTopics', function () {
  var now = Date.now();

  it('returns subjects with real retention data, lowest avgR first', function () {
    // Three subjects: A is overdue (low retention), B is due, C is strong
    var cards = [
      { id: 'a1', subj: 'Alpha' }, { id: 'a2', subj: 'Alpha' },
      { id: 'b1', subj: 'Beta' }, { id: 'b2', subj: 'Beta' },
      { id: 'c1', subj: 'Gamma' }, { id: 'c2', subj: 'Gamma' }
    ];
    var stats = {
      a1: { seen: 3, correct: 2, wrong: 1, stability: 1, lastReview: now - 60 * DAY, due: now - 50 * DAY },
      a2: { seen: 3, correct: 2, wrong: 1, stability: 1, lastReview: now - 60 * DAY, due: now - 50 * DAY },
      b1: { seen: 3, correct: 3, wrong: 0, stability: 5, lastReview: now - 3 * DAY, due: now + DAY },
      b2: { seen: 3, correct: 3, wrong: 0, stability: 5, lastReview: now - 3 * DAY, due: now + DAY },
      c1: { seen: 3, correct: 3, wrong: 0, stability: 30, lastReview: now - DAY, due: now + 20 * DAY },
      c2: { seen: 3, correct: 3, wrong: 0, stability: 30, lastReview: now - DAY, due: now + 20 * DAY }
    };
    var result = weakTopics(cards, stats, now, 3);
    expect(result).toHaveLength(3);
    // Alpha has the lowest retention (stability 1, reviewed 60 days ago)
    expect(result[0]).toBe('Alpha');
    // All three subjects are returned
    expect(result).toContain('Beta');
    expect(result).toContain('Gamma');
  });

  it('never includes nodata subjects (fewer than 2 seen cards)', function () {
    var cards = [
      { id: 'a1', subj: 'Has Data' }, { id: 'a2', subj: 'Has Data' },
      { id: 'b1', subj: 'No Data' }
    ];
    var stats = {
      a1: { seen: 3, correct: 3, wrong: 0, stability: 10, lastReview: now - DAY, due: now + 5 * DAY },
      a2: { seen: 3, correct: 3, wrong: 0, stability: 10, lastReview: now - DAY, due: now + 5 * DAY },
      b1: { seen: 1, correct: 1, wrong: 0, stability: 5, lastReview: now - DAY, due: now + DAY }
    };
    var result = weakTopics(cards, stats, now, 3);
    expect(result).toEqual(['Has Data']);
  });

  it('returns an empty array when no subjects have retention data', function () {
    var cards = [{ id: 'a1', subj: 'Solo' }];
    var stats = {
      a1: { seen: 1, correct: 1, wrong: 0, stability: 5, lastReview: now - DAY, due: now + DAY }
    };
    var result = weakTopics(cards, stats, now, 3);
    expect(result).toEqual([]);
  });

  it('returns fewer than count when fewer subjects qualify', function () {
    var cards = [
      { id: 'a1', subj: 'Only' }, { id: 'a2', subj: 'Only' }
    ];
    var stats = {
      a1: { seen: 3, correct: 3, wrong: 0, stability: 10, lastReview: now - DAY, due: now + 5 * DAY },
      a2: { seen: 3, correct: 3, wrong: 0, stability: 10, lastReview: now - DAY, due: now + 5 * DAY }
    };
    var result = weakTopics(cards, stats, now, 3);
    expect(result).toEqual(['Only']);
  });

  it('defaults to 3 when count is omitted', function () {
    var cards = [];
    var stats = {};
    // Build 5 subjects with 2 seen cards each
    ['A', 'B', 'C', 'D', 'E'].forEach(function (name, i) {
      var id1 = name + '1';
      var id2 = name + '2';
      cards.push({ id: id1, subj: name }, { id: id2, subj: name });
      var stab = 2 + i * 5; // different stabilities so retention differs
      stats[id1] = { seen: 3, correct: 3, wrong: 0, stability: stab, lastReview: now - 2 * DAY, due: now + stab * DAY };
      stats[id2] = { seen: 3, correct: 3, wrong: 0, stability: stab, lastReview: now - 2 * DAY, due: now + stab * DAY };
    });
    var result = weakTopics(cards, stats, now);
    expect(result).toHaveLength(3);
  });

  it('breaks ties deterministically by subject name', function () {
    // Two subjects with identical retention
    var cards = [
      { id: 'z1', subj: 'Zebra' }, { id: 'z2', subj: 'Zebra' },
      { id: 'a1', subj: 'Aardvark' }, { id: 'a2', subj: 'Aardvark' }
    ];
    var shared = { seen: 3, correct: 3, wrong: 0, stability: 10, lastReview: now - DAY, due: now + 5 * DAY };
    var stats = { z1: shared, z2: shared, a1: shared, a2: shared };
    var result = weakTopics(cards, stats, now, 2);
    expect(result).toEqual(['Aardvark', 'Zebra']);
  });

  it('degrades to an empty list on bad input instead of throwing', function () {
    expect(weakTopics(null, null, now)).toEqual([]);
    expect(weakTopics([], {}, now)).toEqual([]);
  });
});

describe('weakTopics with empty cards', function () {
  it('returns empty when cards array is empty', function () {
    var result = weakTopics([], {}, Date.now(), 3);
    expect(result).toEqual([]);
  });
});
