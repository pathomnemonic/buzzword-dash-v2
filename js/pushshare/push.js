/**
 * push.js — the push and share foundation's push registration and tap routing, ported
 * from @pathomnemonic/push-share-client (client/src/push.ts) to this app's plain JS.
 * Same API and behavior as the fleet package. Uses @capacitor/push-notifications, the
 * native plugin, on both platforms:
 * - iOS: registration yields a native APNs token, stored with provider 'apns'. The
 *   send-push dispatcher sends to APNs directly from Supabase. No Firebase SDK and no
 *   GoogleService-Info.plist exist anywhere on the iOS path.
 * - Android: the native plugin yields an FCM token (it talks to FCM under the hood),
 *   stored with provider 'fcm'. FCM is Google's only route to Android system push, so
 *   the app build still needs a Google project with FCM enabled and its
 *   google-services.json; without one, Android registration simply fails and the app
 *   runs without remote push. There is no way around that and this module does not
 *   pretend otherwise.
 * Tokens land in public.device_tokens with their provider; the send-push dispatcher
 * is the only thing that ever sends, and it routes strictly by provider.
 */

import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';

/**
 * The one write this module needs from Supabase. The structural shape matches the
 * supabase-js call shape without taking a dependency on the client library, so the
 * app passes its own client (leaderboard.getClient()).
 * @param {{from: (table: string) => {upsert: (row: object, options?: object) => Promise<{error: {message: string}|null}>}}} client
 */
export function supabaseDeviceTokenWriter(client) {
  return async function (row) {
    var res = await client
      .from('device_tokens')
      .upsert(row, {
        onConflict: 'user_id,app_id,fcm_token'
      });
    if (res.error) throw new Error('device token upsert failed: ' + res.error.message);
  };
}

function currentPlatform() {
  var platform = Capacitor.getPlatform();
  return platform === 'ios' || platform === 'android' ? platform : null;
}

function providerFor(platform) {
  return platform === 'ios' ? 'apns' : 'fcm';
}

async function upsertToken(appId, options, platform, token) {
  var userId = await options.getUserId();
  if (!userId || !token) return;
  var now = new Date().toISOString();
  await options.writeToken({
    user_id: userId,
    app_id: appId,
    platform: platform,
    provider: providerFor(platform),
    fcm_token: token,
    app_version: options.appVersion != null ? options.appVersion : null,
    updated_at: now,
    last_seen_at: now,
    revoked_at: null
  });
  if (options.onToken) options.onToken(token);
}

/**
 * Request permission in context (never at cold start), register with the native
 * plugin, upsert the token with its provider, and keep it fresh: the plugin's
 * registration event fires again whenever the token rotates. Returns null when
 * permission is denied, the platform is web, registration errors (for example an
 * Android build with no FCM project behind it), or nobody is signed in: in every
 * one of those cases the app simply has no remote push, and nothing here nags
 * about it.
 * @param {string} appId one of 'improv' | 'roundsy' | 'dxdash' | 'languagedash'
 * @param {{getUserId: () => Promise<string|null>, writeToken: (row: object) => Promise<void>,
 *          appVersion?: string|null, requestPermission?: boolean,
 *          onToken?: (token: string) => void}} options
 * @returns {Promise<{token: string, platform: string, provider: string}|null>}
 */
export async function registerPush(appId, options) {
  if (!Capacitor.isNativePlatform()) return null;
  var platform = currentPlatform();
  if (!platform) return null;
  var permission = await PushNotifications.checkPermissions();
  if (permission.receive !== 'granted' && options.requestPermission !== false) {
    permission = await PushNotifications.requestPermissions();
  }
  if (permission.receive !== 'granted') return null;

  var firstToken = new Promise(function (resolve) {
    void PushNotifications.addListener('registration', function (token) {
      resolve(token.value || null);
      void upsertToken(appId, options, platform, token.value).catch(function () {
        // A failed upsert leaves any previous token in place; the
        // next app open retries. Nothing user visible depends on it.
      });
    });
    void PushNotifications.addListener('registrationError', function () {
      resolve(null);
    });
  });
  await PushNotifications.register();
  var token = await firstToken;
  if (!token) return null;
  return { token: token, platform: platform, provider: providerFor(platform) };
}

/** Route table: path prefix to handler, longest match wins. */
function dispatchRoute(routes, path) {
  var prefixes = Object.keys(routes).sort(function (a, b) { return b.length - a.length; });
  for (var i = 0; i < prefixes.length; i++) {
    if (path.startsWith(prefixes[i])) {
      routes[prefixes[i]](path);
      return true;
    }
  }
  return false;
}

/**
 * Push taps carry a `route` in the data payload (for example "/r/AB12CD" or
 * "/d/<token>"); personal detail never rides in the visible title or body, only
 * in data like this.
 * @param {Object<string, (path: string) => void>} routes
 */
export async function onNotificationRoute(routes) {
  return PushNotifications.addListener(
    'pushNotificationActionPerformed',
    function (event) {
      var data = (event.notification && event.notification.data) || {};
      var route = data['route'];
      if (typeof route === 'string') dispatchRoute(routes, route);
    }
  );
}

/** Universal Links and App Links land here as appUrlOpen events. */
export async function onAppUrlOpen(routes) {
  return App.addListener('appUrlOpen', function (event) {
    try {
      dispatchRoute(routes, new URL(event.url).pathname);
    } catch (e) {
      // A malformed URL from another app is not ours to route.
    }
  });
}
