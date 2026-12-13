import { describe, it, expect, beforeEach } from 'vitest';
import { renderInboxSection } from '../../js/pushshareui.js';

const flush = () => new Promise((r) => setTimeout(r, 0));
const lbWith = (userId, entries) => ({ getUserId: () => userId, _rpc: () => Promise.resolve({ success: true, data: { ok: true, entries } }) });

describe('the Profile inbox fold only exists when it has something to show', () => {
  let box;
  beforeEach(() => { document.body.innerHTML = '<div id="mount"></div>'; box = document.getElementById('mount'); });

  it('adds nothing for a signed out player (the one-page Profile must fit a 320x568 phone)', async () => {
    renderInboxSection(box, { getLeaderboard: () => lbWith(null, []), toast: () => {} });
    await flush();
    expect(box.children.length).toBe(0);
  });

  it('adds nothing when there are no notices', async () => {
    renderInboxSection(box, { getLeaderboard: () => lbWith('u1', []), toast: () => {} });
    await flush();
    expect(box.children.length).toBe(0);
  });

  it('shows a fold with the unread count when there are notices, and never stacks a second one', async () => {
    const entries = [{ id: 1, title: 'A month of Pro', body: 'Your friend joined', created_at: '2026-12-01T10:00:00Z', read_at: null }];
    const ctx = { getLeaderboard: () => lbWith('u1', entries), toast: () => {} };
    renderInboxSection(box, ctx);
    await flush();
    expect(box.querySelector('#pushInboxBox')).toBeTruthy();
    expect(box.querySelector('#pushInboxState').textContent).toBe('1 new');
    renderInboxSection(box, ctx);
    await flush();
    expect(box.querySelectorAll('#pushInboxBox').length).toBe(1);
  });
});
