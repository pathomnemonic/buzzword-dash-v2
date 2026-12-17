/**
 * nudgescheduler.js — schedule the FSRS review nudge as a local notification.
 *
 * Uses notification id 4103 (4101 is the daily reminder, 4102 is the study digest).
 * Reuses the existing scheduling helpers from js/pushshare/localnotifications.js and
 * the permission posture from js/reminders.js: never requests permission at schedule
 * time, checks silently, and swallows every failure.
 */

import { isNative } from './native.js';
import { nextReviewNudge, nudgeBody } from './reviewnudge.js';

export var NUDGE_NOTIFICATION_ID = 4103;
var NUDGE_TITLE = 'Dx Dash';

var _testPlugin = null;
var _plugin = null;
var _lastScheduledAt = 0;
var _lastCount = 0;

function loadPlugin() {
  if (_testPlugin) return Promise.resolve(_testPlugin);
  if (_plugin) return Promise.resolve(_plugin);
  if (!isNative()) return Promise.resolve(null);
  return import('@capacitor/local-notifications').then(function (m) {
    _plugin = m.LocalNotifications || null;
    return _plugin;
  }).catch(function () { return null; });
}

/**
 * Schedule (or reschedule) the FSRS review nudge, or cancel it.
 *
 * @param {{enabled: boolean, cardStats: object, cardIds: string[], now?: number}} opts
 * @returns {Promise<void>}
 */
export function syncReviewNudge(opts) {
  if (!_testPlugin && !isNative()) return Promise.resolve();
  var now = opts.now || Date.now();
  return loadPlugin().then(function (p) {
    if (!p) return;
    if (!opts.enabled) {
      _lastScheduledAt = 0;
      _lastCount = 0;
      return p.cancel({ notifications: [{ id: NUDGE_NOTIFICATION_ID }] });
    }
    var nudge = nextReviewNudge(opts.cardStats, opts.cardIds, now);
    if (!nudge) {
      _lastScheduledAt = 0;
      _lastCount = 0;
      return p.cancel({ notifications: [{ id: NUDGE_NOTIFICATION_ID }] });
    }
    // Don't reschedule if nothing changed
    if (nudge.at === _lastScheduledAt && nudge.count === _lastCount) return;
    return p.checkPermissions().then(function (perm) {
      if (perm.display !== 'granted') return;
      var at = new Date(nudge.at);
      // If the due time is in the past or very soon, schedule 1 minute out
      if (at.getTime() <= now + 5000) at = new Date(now + 60000);
      return p.schedule({
        notifications: [{
          id: NUDGE_NOTIFICATION_ID,
          title: NUDGE_TITLE,
          body: nudgeBody(nudge.count),
          schedule: { at: at, allowWhileIdle: true },
          isExactNotification: false,
          extra: { route: '/review' }
        }]
      }).then(function () {
        _lastScheduledAt = nudge.at;
        _lastCount = nudge.count;
      });
    });
  }).catch(function () { /* a nudge that cannot be scheduled must never break the app */ });
}

/**
 * Cancel the nudge notification. Called when reminders are turned off.
 * @returns {Promise<void>}
 */
export function cancelReviewNudge() {
  _lastScheduledAt = 0;
  _lastCount = 0;
  return loadPlugin().then(function (p) {
    if (p) return p.cancel({ notifications: [{ id: NUDGE_NOTIFICATION_ID }] });
  }).catch(function () {});
}

/** For tests. */
export function setNudgePluginForTest(plugin) {
  _testPlugin = plugin;
  _plugin = null;
  _lastScheduledAt = 0;
  _lastCount = 0;
}
