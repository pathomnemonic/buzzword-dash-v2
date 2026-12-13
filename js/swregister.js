/**
 * swregister.js — registers the offline service worker and tells the page when a new version is ready.
 *
 * A new worker that finishes installing while an older one still controls the page means the player
 * is running stale files; onUpdate lets the UI offer a reload. The first install (no controller yet)
 * is not an update.
 */

/**
 * @param {ServiceWorkerContainer} container  navigator.serviceWorker
 * @param {function(): void} [onUpdate]
 * @returns {Promise<ServiceWorkerRegistration>}
 */
export function registerServiceWorker(container, onUpdate) {
  // Was an older worker already in control when the page started? Read before registering: sw.js calls skipWaiting()
  // and clients.claim(), and on a first visit Firefox can hand the page its controller before the "installed" event
  // reaches it, which made a brand new visitor see "Update available". Only a page that began controlled can be stale.
  var wasControlled = !!container.controller;
  return container.register('sw.js').then(function (reg) {
    function watch(worker) {
      if (!worker) return;
      worker.addEventListener('statechange', function () {
        if (worker.state === 'installed' && wasControlled && container.controller && onUpdate) onUpdate();
      });
    }
    if (reg.waiting && wasControlled && container.controller && onUpdate) onUpdate();
    watch(reg.installing);
    reg.addEventListener('updatefound', function () { watch(reg.installing); });
    return reg;
  });
}
