// @vitest-environment node
//
// The FSRS review nudge scheduler (js/nudgescheduler.js).
// Uses the plugin test seam style from tests/unit/reminders.test.js.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { syncReviewNudge, cancelReviewNudge, setNudgePluginForTest, NUDGE_NOTIFICATION_ID } from '../../js/nudgescheduler.js';

var DAY = 86400000;

describe('review nudge scheduler', function () {
  var plugin;
  beforeEach(function () {
    localStorage.clear();
    plugin = {
      checkPermissions: vi.fn(async function () { return { display: 'granted' }; }),
      requestPermissions: vi.fn(async function () { return { display: 'granted' }; }),
      schedule: vi.fn(async function () { return {}; }),
      cancel: vi.fn(async function () {})
    };
    setNudgePluginForTest(plugin);
  });

  it('schedules a notification at the earliest future due time with the correct copy', async function () {
    var now = 1000000;
    var stats = {
      a: { seen: 3, due: now + DAY },
      b: { seen: 3, due: now + 2 * DAY }
    };
    await syncReviewNudge({ enabled: true, cardStats: stats, cardIds: ['a', 'b'], now: now });
    expect(plugin.schedule).toHaveBeenCalledTimes(1);
    var n = plugin.schedule.mock.calls[0][0].notifications[0];
    expect(n.id).toBe(NUDGE_NOTIFICATION_ID);
    expect(n.body).toBe('You have 1 card ready for review.');
    expect(n.schedule.at).toEqual(new Date(now + DAY));
    expect(n.schedule.allowWhileIdle).toBe(true);
    expect(n.isExactNotification).toBe(false);
    expect(n.extra).toEqual({ route: '/review' });
  });

  it('includes already-due cards in the count', async function () {
    var now = 1000000;
    var stats = {
      a: { seen: 3, due: now - 100 },
      b: { seen: 3, due: now + DAY }
    };
    await syncReviewNudge({ enabled: true, cardStats: stats, cardIds: ['a', 'b'], now: now });
    var n = plugin.schedule.mock.calls[0][0].notifications[0];
    expect(n.body).toBe('You have 2 cards ready for review.');
  });

  it('cancels when disabled', async function () {
    await syncReviewNudge({ enabled: false, cardStats: {}, cardIds: [], now: 1000 });
    expect(plugin.cancel).toHaveBeenCalledWith({ notifications: [{ id: NUDGE_NOTIFICATION_ID }] });
    expect(plugin.schedule).not.toHaveBeenCalled();
  });

  it('cancels when nothing is upcoming', async function () {
    await syncReviewNudge({ enabled: true, cardStats: {}, cardIds: [], now: 1000 });
    expect(plugin.cancel).toHaveBeenCalledWith({ notifications: [{ id: NUDGE_NOTIFICATION_ID }] });
  });

  it('does not reschedule when nothing has changed', async function () {
    var now = 1000000;
    var stats = { a: { seen: 3, due: now + DAY } };
    await syncReviewNudge({ enabled: true, cardStats: stats, cardIds: ['a'], now: now });
    expect(plugin.schedule).toHaveBeenCalledTimes(1);
    await syncReviewNudge({ enabled: true, cardStats: stats, cardIds: ['a'], now: now + 1000 });
    expect(plugin.schedule).toHaveBeenCalledTimes(1); // same time: no reschedule
  });

  it('does nothing without permission (silent degradation)', async function () {
    plugin.checkPermissions.mockResolvedValue({ display: 'denied' });
    var now = 1000000;
    var stats = { a: { seen: 3, due: now + DAY } };
    await syncReviewNudge({ enabled: true, cardStats: stats, cardIds: ['a'], now: now });
    expect(plugin.schedule).not.toHaveBeenCalled();
  });

  it('a failing phone never throws into the app', async function () {
    plugin.checkPermissions.mockRejectedValue(new Error('boom'));
    await expect(syncReviewNudge({ enabled: true, cardStats: { a: { seen: 3, due: Date.now() + DAY } }, cardIds: ['a'] })).resolves.toBeUndefined();
  });

  it('cancelReviewNudge cancels the nudge id', async function () {
    await cancelReviewNudge();
    expect(plugin.cancel).toHaveBeenCalledWith({ notifications: [{ id: NUDGE_NOTIFICATION_ID }] });
  });
});
