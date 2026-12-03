/**
 * localnotifications.js — the push and share foundation's local notification helpers,
 * ported from @pathomnemonic/push-share-client (client/src/localNotifications.ts) to
 * this app's plain JS. Thin scheduling helpers over @capacitor/local-notifications
 * for the opt in, on device reminders. Everything here is local only; nothing in this
 * module talks to a server.
 */

import { LocalNotifications } from '@capacitor/local-notifications';

/** @returns {Promise<boolean>} true when notifications may be shown */
export async function ensureLocalNotificationPermission() {
  var status = await LocalNotifications.checkPermissions();
  if (status.display !== 'granted') {
    status = await LocalNotifications.requestPermissions();
  }
  return status.display === 'granted';
}

/**
 * A reminder: { id (stable numeric id; reusing an id replaces that reminder),
 * title, body, at?: Date, data?: object (in app routing data, read back on tap) }.
 * @param {object} reminder
 */
export async function scheduleLocal(reminder) {
  await LocalNotifications.schedule({
    notifications: [
      {
        id: reminder.id,
        title: reminder.title,
        body: reminder.body,
        schedule: reminder.at ? { at: reminder.at } : undefined,
        extra: reminder.data != null ? reminder.data : null
      }
    ]
  });
}

/** @param {object[]} reminders */
export async function scheduleLocalMany(reminders) {
  if (reminders.length === 0) return;
  await LocalNotifications.schedule({
    notifications: reminders.map(function (reminder) {
      return {
        id: reminder.id,
        title: reminder.title,
        body: reminder.body,
        schedule: reminder.at ? { at: reminder.at } : undefined,
        extra: reminder.data != null ? reminder.data : null
      };
    })
  });
}

/** @param {number[]} ids */
export async function cancelLocal(ids) {
  if (ids.length === 0) return;
  await LocalNotifications.cancel({
    notifications: ids.map(function (id) { return { id: id }; })
  });
}

/**
 * @param {(data: object|null) => void} handler
 * @returns {Promise<{remove: () => Promise<void>}>}
 */
export async function onLocalNotificationTap(handler) {
  return LocalNotifications.addListener(
    'localNotificationActionPerformed',
    function (event) {
      handler(
        (event.notification && event.notification.extra) || null
      );
    }
  );
}
