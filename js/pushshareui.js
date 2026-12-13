/**
 * pushshareui.js — the two screens push and share add to Dx Dash:
 * - Settings → Study: the push notification preferences (the two opt in
 *   categories from js/pushshare.js, both off by default, stored server side
 *   in public.notification_preferences) and the study digest reminder (local,
 *   one a day, only when review is due).
 * - Profile: the inbox, a minimal list of the notices that landed in the app
 *   (database/pushshare.sql). A referral credit always lands here, whether or
 *   not its push category is on — that is the whole point of the inbox.
 *
 * Both renderers take a ctx with the leaderboard and a toast, in the shape
 * the rest of the app passes around (see fillProfileAccount in main.js).
 */

import { createElement } from './dom.js';
import { storage } from './storage.js';
import {
  PUSH_CATEGORIES,
  getPushPreferences,
  setPushPreference,
  registerDxPush,
  fetchInbox,
  markInboxRead
} from './pushshare.js';
import { ensureLocalNotificationPermission } from './pushshare/localnotifications.js';

function toggleRow(label, desc, on, onFlip) {
  var row = createElement('div', { className: 'setting-row' });
  var labelBox = createElement('div');
  labelBox.style.flex = '1';
  labelBox.appendChild(createElement('div', { className: 'setting-label-text', text: label }));
  labelBox.appendChild(createElement('span', { className: 'setting-sublabel', text: desc }));
  row.appendChild(labelBox);
  var toggle = createElement('div', {
    className: 'toggle' + (on ? ' on' : ''),
    attributes: { role: 'switch', tabindex: '0', 'aria-label': label, 'aria-checked': on ? 'true' : 'false' }
  });
  var state = { on: !!on };
  var flip = function () {
    var next = !state.on;
    state.on = next;
    toggle.classList.toggle('on', next);
    toggle.setAttribute('aria-checked', next ? 'true' : 'false');
    onFlip(next, function revert() {
      state.on = !next;
      toggle.classList.toggle('on', !next);
      toggle.setAttribute('aria-checked', !next ? 'true' : 'false');
    });
  };
  toggle.addEventListener('click', flip);
  toggle.addEventListener('keydown', function (e) {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); }
  });
  row.appendChild(toggle);
  return row;
}

/**
 * The push and digest block for Settings → Study, appended after the study
 * rows. Signed out, the push rows explain themselves and stay off; the digest
 * is on device and works either way.
 * @param {HTMLElement} content
 * @param {{getLeaderboard: () => object|null, toast: (msg: string) => void}} ctx
 */
export function renderPushSettings(content, ctx) {
  var lb = ctx.getLeaderboard ? ctx.getLeaderboard() : null;
  var userId = lb && lb.getUserId ? lb.getUserId() : null;
  var client = lb && lb.getClient ? lb.getClient() : null;

  var head = createElement('div', { className: 'setting-sublabel', text: 'Push notifications' });
  head.style.cssText = 'margin:14px 0 4px;font-weight:700';
  content.appendChild(head);

  if (!userId || !client) {
    var note = createElement('div', {
      className: 'setting-sublabel',
      text: 'Sign in (Friends → Account) to choose push notifications. Your notices still land in the inbox on your profile.'
    });
    note.style.cssText = 'margin:2px 0 8px;line-height:1.4';
    content.appendChild(note);
  } else {
    PUSH_CATEGORIES.forEach(function (cat) {
      var row = toggleRow(cat.label, cat.desc, false, function (next, revert) {
        setPushPreference(client, userId, cat.category, next).then(function (ok) {
          if (!ok) {
            revert();
            ctx.toast('Could not save that setting. Check your connection and try again.');
            return;
          }
          // Turning any category on is the moment push permission is asked
          // for: in context, never at cold start (foundation registerPush).
          if (next) registerDxPush(lb);
        });
      });
      row.setAttribute('data-push-category', cat.category);
      content.appendChild(row);
    });
    getPushPreferences(client, userId).then(function (prefs) {
      PUSH_CATEGORIES.forEach(function (cat) {
        var row = content.querySelector('[data-push-category="' + cat.category + '"]');
        if (!row) return;
        var toggle = row.querySelector('.toggle');
        if (!toggle) return;
        var on = !!prefs[cat.category];
        toggle.classList.toggle('on', on);
        toggle.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    });
  }

  // The study digest: a local reminder, on this device only.
  var digestOn = !!storage.get('studyDigest');
  content.appendChild(toggleRow(
    '📚 Study digest',
    'One local reminder a day at your reminder time, only on days when cases are due for review. Nothing is sent from a server.',
    digestOn,
    function (next, revert) {
      if (next) {
        ensureLocalNotificationPermission().then(function (granted) {
          if (!granted) {
            revert();
            ctx.toast('Notifications were blocked. Turn them on for Dx Dash in your phone settings.');
            return;
          }
          storage.set('studyDigest', true);
          document.dispatchEvent(new CustomEvent('dx:reminders-changed'));
        }).catch(function () {
          revert();
          ctx.toast('This device cannot show notifications.');
        });
        return;
      }
      storage.set('studyDigest', false);
      document.dispatchEvent(new CustomEvent('dx:reminders-changed'));
    }
  ));
}

/**
 * The inbox fold for the Profile screen, in the same shape as the account
 * fold: a summary line with the unread count, and the notices inside.
 * @param {HTMLElement} container
 * @param {{getLeaderboard: () => object|null, toast: (msg: string) => void}} ctx
 */
export function renderInboxSection(container, ctx) {
  var lb = ctx.getLeaderboard ? ctx.getLeaderboard() : null;
  // The fold exists only when there is something in it. An always-present "Inbox: nothing yet" row made the Profile screen
  // taller than a 320x568 phone (the one-page screens must not scroll, tests/e2e/fit.spec.js), for a player who has no
  // notices or is not signed in. A notice still gets its row, which the player can open.
  if (!lb || !lb.getUserId || !lb.getUserId()) return;
  var rpc = function (name, args) { return lb._rpc(name, args); };
  fetchInbox(rpc).then(function (res) {
    if (!res.ok || res.entries.length === 0) return;
    if (container.querySelector('#pushInboxBox')) return; // (already shown: a second fill must not stack a second fold)
    var box = createElement('details', { className: 'profile-fold', attributes: { id: 'pushInboxBox' } });
    var summary = createElement('summary', { className: 'profile-fold-summary' });
    summary.appendChild(createElement('span', { text: '📥 Inbox' }));
    var state = createElement('span', { className: 'profile-fold-state', attributes: { id: 'pushInboxState' }, text: '' });
    summary.appendChild(state);
    box.appendChild(summary);
    var body = createElement('div', { className: 'profile-account', attributes: { id: 'pushInbox' } });
    box.appendChild(body);
    container.appendChild(box);
    var unread = res.entries.filter(function (e) { return !e.read_at; }).length;
    state.textContent = unread > 0 ? unread + ' new' : res.entries.length + ' notices';
    res.entries.forEach(function (entry) {
      var item = createElement('div', { className: 'setting-row' });
      var textBox = createElement('div');
      textBox.style.flex = '1';
      var title = createElement('div', { className: 'setting-label-text', text: entry.title || '' });
      if (!entry.read_at) title.style.fontWeight = '800';
      textBox.appendChild(title);
      textBox.appendChild(createElement('span', { className: 'setting-sublabel', text: entry.body || '' }));
      var when = entry.created_at ? new Date(entry.created_at) : null;
      if (when && !isNaN(when.getTime())) {
        textBox.appendChild(createElement('span', {
          className: 'setting-sublabel',
          text: when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
        }));
      }
      item.appendChild(textBox);
      if (!entry.read_at) {
        var readBtn = createElement('button', {
          className: 'btn btn-outline btn-sm',
          text: 'Mark read',
          attributes: { type: 'button', 'aria-label': 'Mark this notice read' }
        });
        readBtn.addEventListener('click', function () {
          markInboxRead(rpc, entry.id).then(function (ok) {
            if (ok) {
              entry.read_at = new Date().toISOString();
              title.style.fontWeight = '';
              readBtn.remove();
            } else {
              ctx.toast('Could not mark that read. Try again in a moment.');
            }
          });
        });
        item.appendChild(readBtn);
      }
      body.appendChild(item);
    });
  });
}
