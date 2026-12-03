// @vitest-environment node
//
// Dx Dash push and share (js/pushshare.js): the spoiler free result grid, the case
// and milestone cards, the server held challenges, the push preferences, and the
// study digest. The server side is covered by pushsharesql.test.js.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const ln = vi.hoisted(() => ({
  schedule: vi.fn(async () => ({})),
  cancel: vi.fn(async () => ({})),
  checkPermissions: vi.fn(async () => ({ display: 'granted' })),
  requestPermissions: vi.fn(async () => ({ display: 'granted' })),
  addListener: vi.fn(async () => ({ remove: async () => {} }))
}));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: ln }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' }
}));
vi.mock('@capacitor/share', () => ({ Share: { share: vi.fn(async () => ({})) } }));
vi.mock('@capacitor/app', () => ({ App: { addListener: vi.fn(async () => ({ remove: async () => {} })) } }));
vi.mock('@capacitor/push-notifications', () => ({
  PushNotifications: { checkPermissions: vi.fn(async () => ({ receive: 'granted' })), addListener: vi.fn(async () => ({})), register: vi.fn(async () => {}) }
}));

import {
  resultGridSquares, resultGridText, caseResultCardSpec, milestoneCardSpec, difficultyLabel,
  challengeResultFor, createServerChallenge, resolveServerChallenge, completeServerChallenge,
  comparisonRows, serverChallengeUrl, parseServerChallengeToken, isServerChallengeToken,
  getPushPreferences, setPushPreference, studyDigestBody, syncStudyDigest,
  fetchInbox, markInboxRead, CATEGORY_REWARDS, CATEGORY_CHALLENGES, PUSH_CATEGORIES
} from '../../js/pushshare.js';

// A fixture run: three cases with answers and clues that must never leak into a share.
const FIXTURE_CARDS = [
  { id: 'fx001', subj: 'Neurology', bw: ['Fixture clue one', 'Fixture clue two'], ans: 'Fixture Diagnosis Alpha', d: ['Fixture Distractor A'] },
  { id: 'fx002', subj: 'Cardiology', bw: ['Fixture clue three'], ans: 'Fixture Diagnosis Beta', d: ['Fixture Distractor B'] },
  { id: 'fx003', subj: 'Pediatrics', bw: ['Fixture clue four', 'Fixture clue five', 'Fixture clue six'], ans: 'Fixture Diagnosis Gamma', d: [] }
];
const FIXTURE_RUN = [
  { card: FIXTURE_CARDS[0], ok: true, choice: 'Fixture Diagnosis Alpha', scoreAwarded: 850 },
  { card: FIXTURE_CARDS[1], ok: false, choice: 'Fixture Distractor B', scoreAwarded: 0 },
  { card: FIXTURE_CARDS[2], ok: true, choice: 'Fixture Diagnosis Gamma', scoreAwarded: 640 }
];
const TOKEN = '0123456789abcdef0123456789abcdef01234567';

describe('the spoiler free result grid', () => {
  it('draws one square per case, in run order, five to a row', () => {
    expect(resultGridSquares(FIXTURE_RUN)).toBe('🟩🟥🟩');
    const seven = Array.from({ length: 7 }, (_, i) => ({ ok: i % 2 === 0 }));
    expect(resultGridSquares(seven)).toBe('🟩🟥🟩🟥🟩\n🟥🟩');
  });

  it('contains the score and the referral link, and no answer, clue, or distractor', () => {
    const text = resultGridText(FIXTURE_RUN, { modeLabel: 'Endless', score: 1490, correct: 2, wrong: 1 },
      'https://example.test/?r=abcdef012345');
    expect(text).toContain('🏆 Score: 1,490');
    expect(text).toContain('✅ 2/3');
    expect(text).toContain('https://example.test/?r=abcdef012345');
    for (const card of FIXTURE_CARDS) {
      expect(text).not.toContain(card.ans);
      for (const clue of card.bw) expect(text).not.toContain(clue);
      for (const d of card.d) expect(text).not.toContain(d);
    }
  });
});

describe('the case result card', () => {
  it('names the diagnosis the player picked, the difficulty, and the score', () => {
    const spec = caseResultCardSpec(FIXTURE_RUN[0], { speed: 1.5 });
    const all = spec.lines.map((l) => l.text).join('\n');
    expect(all).toContain('Fixture Diagnosis Alpha'); // the player's own pick, which landed
    expect(all).toContain('Difficulty: Speed 1.5×');
    expect(all).toContain('Score: +850');
    expect(all).toContain('Subject: Neurology');
  });

  it('a missed case shows the wrong pick, never the right answer', () => {
    const spec = caseResultCardSpec(FIXTURE_RUN[1], { speed: 1 });
    const all = spec.lines.map((l) => l.text).join('\n');
    expect(all).toContain('Fixture Distractor B'); // what the player picked
    expect(all).not.toContain('Fixture Diagnosis Beta'); // the answer key stays off the card
    expect(all).toContain('❌ Missed');
  });

  it('difficulty falls back to 1× for a missing or broken speed', () => {
    expect(difficultyLabel(undefined)).toBe('Speed 1×');
    expect(difficultyLabel(0)).toBe('Speed 1×');
    expect(difficultyLabel(2)).toBe('Speed 2×');
  });
});

describe('the milestone card', () => {
  it('carries the milestone on the same card shape', () => {
    const cards = milestoneCardSpec('cards', 1000);
    expect(cards.lines.map((l) => l.text).join('\n')).toContain('1,000 cards met');
    const days = milestoneCardSpec('days', 30);
    expect(days.lines.map((l) => l.text).join('\n')).toContain('30 days of studying');
    expect(cards.width).toBe(days.width);
    expect(cards.background).toEqual(days.background);
  });
});

describe('server challenges', () => {
  it('the token shape is strict, and the URL round trips', () => {
    expect(isServerChallengeToken(TOKEN)).toBe(true);
    expect(isServerChallengeToken('abc')).toBe(false);
    expect(isServerChallengeToken(TOKEN.toUpperCase())).toBe(false);
    const url = serverChallengeUrl('https://example.test/app/', TOKEN);
    expect(url).toBe('https://example.test/app/dx?c=' + TOKEN);
    expect(parseServerChallengeToken('?c=' + TOKEN)).toBe(TOKEN);
    expect(parseServerChallengeToken('?c=short')).toBe(null);
    expect(parseServerChallengeToken('')).toBe(null);
  });

  it('the stored result is whitelisted before it ever leaves the device', () => {
    const cleaned = challengeResultFor(
      { score: 1490, correct: 2, wrong: 1, bestStreak: 2, ans: 'Fixture Diagnosis Alpha', card_ids: ['fx001'] },
      'A name that is far too long for a challenge card'
    );
    expect(cleaned).toEqual({ name: 'A name that is far too long fo', score: 1490, correct: 2, wrong: 1, bestStreak: 2 });
    expect(JSON.stringify(cleaned)).not.toContain('Fixture Diagnosis');
  });

  it('create sends only the seed, ids, and cleaned result, and returns the token', async () => {
    const calls = [];
    const rpc = async (name, args) => { calls.push([name, args]); return { success: true, data: { ok: true, token: TOKEN } }; };
    const res = await createServerChallenge(rpc, {
      seed: 42, n: 3, ids: ['fx001', 'fx002', 'fx003'],
      summary: { score: 1490, correct: 2, wrong: 1, bestStreak: 2, ans: 'Fixture Diagnosis Alpha' },
      name: 'Tester'
    });
    expect(res).toEqual({ ok: true, token: TOKEN });
    expect(calls[0][0]).toBe('create_challenge');
    expect(calls[0][1].p_seed).toBe(42);
    expect(calls[0][1].p_card_ids).toEqual(['fx001', 'fx002', 'fx003']);
    expect(JSON.stringify(calls[0][1])).not.toContain('Fixture Diagnosis');
  });

  it('resolve yields the seed and ids only: no score, no result, no answer', async () => {
    const rpc = async () => ({
      success: true,
      data: { ok: true, seed: 42, n: 3, card_ids: ['fx001', 'fx002', 'fx003'], from: 'Tester', completed: false, expires_at: '2027-01-01T00:00:00Z' }
    });
    const res = await resolveServerChallenge(rpc, TOKEN);
    expect(res.ok).toBe(true);
    expect(res.challenge).toEqual({ seed: 42, n: 3, from: 'Tester', score: null, ids: ['fx001', 'fx002', 'fx003'], serverToken: TOKEN, completed: false });
    expect(JSON.stringify(res)).not.toContain('creator');
  });

  it('complete returns the comparison, and the rows line the two results up', async () => {
    const rpc = async () => ({
      success: true,
      data: {
        ok: true, from: 'Tester',
        creator: { name: 'Tester', score: 1490, correct: 2, wrong: 1, bestStreak: 2 },
        recipient: { name: 'Me', score: 1600, correct: 3, wrong: 0, bestStreak: 3 }
      }
    });
    const res = await completeServerChallenge(rpc, TOKEN, { score: 1600, correct: 3, wrong: 0, bestStreak: 3 }, 'Me');
    expect(res.ok).toBe(true);
    const cmp = comparisonRows(res.creator, res.recipient, res.from);
    expect(cmp.verdict).toBe('You beat Tester by 110!');
    expect(cmp.rows[0]).toEqual({ label: 'Score', creator: '1,490', recipient: '1,600' });
    expect(cmp.rows[2]).toEqual({ label: 'Accuracy', creator: '67%', recipient: '100%' });
  });

  it('a dead token resolves to a plain refusal', async () => {
    const rpc = async () => ({ success: true, data: { ok: false, error: 'That challenge is not available any more.' } });
    const res = await resolveServerChallenge(rpc, TOKEN);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('not available');
  });
});

describe('push preferences', () => {
  const fakeClient = (rows, upserts) => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: async () => ({ data: rows, error: null })
        })
      }),
      upsert: async (row, opts) => { upserts.push([row, opts]); return { error: null }; }
    })
  });

  it('both categories exist and default off when no row is stored', async () => {
    expect(PUSH_CATEGORIES.map((c) => c.category)).toEqual([CATEGORY_CHALLENGES, CATEGORY_REWARDS]);
    const prefs = await getPushPreferences(fakeClient([], []), 'user-1');
    expect(prefs).toEqual({ [CATEGORY_CHALLENGES]: false, [CATEGORY_REWARDS]: false });
  });

  it('a stored row wins over the default', async () => {
    const prefs = await getPushPreferences(fakeClient([{ category: CATEGORY_REWARDS, enabled: true }], []), 'user-1');
    expect(prefs[CATEGORY_REWARDS]).toBe(true);
    expect(prefs[CATEGORY_CHALLENGES]).toBe(false);
  });

  it('writes go to the foundation table, scoped to this app, and unknown categories are refused', async () => {
    const upserts = [];
    const ok = await setPushPreference(fakeClient([], upserts), 'user-1', CATEGORY_CHALLENGES, true);
    expect(ok).toBe(true);
    expect(upserts[0][0]).toMatchObject({ user_id: 'user-1', app_id: 'dxdash', category: CATEGORY_CHALLENGES, enabled: true });
    expect(upserts[0][1]).toEqual({ onConflict: 'user_id,app_id,category' });
    expect(await setPushPreference(fakeClient([], upserts), 'user-1', 'streak.guilt', true)).toBe(false);
    expect(upserts.length).toBe(1);
  });
});

describe('the study digest', () => {
  beforeEach(() => { ln.schedule.mockClear(); ln.cancel.mockClear(); });

  it('says a plain count of what is due, and nothing when nothing is due', () => {
    expect(studyDigestBody(0)).toBe('');
    expect(studyDigestBody(1)).toBe('1 case is due for review.');
    expect(studyDigestBody(12)).toBe('12 cases are due for review.');
    expect(studyDigestBody(12)).not.toMatch(/streak|behind|miss/i);
  });

  it('schedules one reminder at the chosen hour when due, and cancels otherwise', async () => {
    const now = new Date(2026, 11, 2, 9, 0, 0).getTime();
    await syncStudyDigest({ enabled: true, hour: 19, dueCount: 4, now });
    expect(ln.schedule).toHaveBeenCalledTimes(1);
    const note = ln.schedule.mock.calls[0][0].notifications[0];
    expect(note.id).toBe(4102);
    expect(note.body).toBe('4 cases are due for review.');
    expect(note.schedule.at).toEqual(new Date(2026, 11, 2, 19));
    await syncStudyDigest({ enabled: true, hour: 19, dueCount: 0, now });
    expect(ln.cancel).toHaveBeenCalledTimes(1);
    await syncStudyDigest({ enabled: false, hour: 19, dueCount: 4, now });
    expect(ln.cancel).toHaveBeenCalledTimes(2);
    expect(ln.schedule).toHaveBeenCalledTimes(1); // still just the once
  });
});

describe('the inbox client', () => {
  it('reads entries through my_inbox and marks them read', async () => {
    const calls = [];
    const rpc = async (name, args) => {
      calls.push([name, args]);
      if (name === 'my_inbox') return { success: true, data: { ok: true, entries: [{ id: 'e1', kind: 'referral.credited', title: 'T', body: 'B' }] } };
      return { success: true, data: { ok: true } };
    };
    const res = await fetchInbox(rpc);
    expect(res.ok).toBe(true);
    expect(res.entries).toHaveLength(1);
    expect(await markInboxRead(rpc, 'e1')).toBe(true);
    expect(calls[1]).toEqual(['mark_inbox_read', { p_id: 'e1' }]);
  });

  it('a signed out inbox is a calm refusal, not a throw', async () => {
    const res = await fetchInbox(null);
    expect(res.ok).toBe(false);
    expect(res.entries).toEqual([]);
  });
});
