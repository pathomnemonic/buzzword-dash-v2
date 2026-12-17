// @vitest-environment node
//
// Pure calculations for the accuracy trend and topic health map (js/studystats.js).

import { describe, it, expect } from 'vitest';
import { dailyAccuracyTrend, subjectHealth, cardTotals, sessionRetention } from '../../js/studystats.js';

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
