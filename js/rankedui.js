/**
 * rankedui.js — the ranked panel (league, trophies, matchmaking) and the
 * trophy results card. The rules live in leagues.js, the server calls in
 * ranked.js; this file is only screens and the match flow.
 */

import { track } from './analytics/index.js';
import { ranked, getCachedTrophies } from './ranked.js';
import { audio } from './audio.js';
import { getLeague, tierName, tierStep, tierProgress, describeLeagueRules } from './leagues.js';
import { leaderboard } from './leaderboard.js';
import { storage } from './storage.js';
import { sessionRetention } from './studystats.js';

var SEARCH_TIMEOUT_MS = 60000;
var CONNECT_TIMEOUT_MS = 30000;
var POLL_MS = 3000;
var MATCH_SECONDS = 90;

var _match = null;      // { matchId, own, opp, role } while a ranked match is on
var _search = null;     // { timers... } while looking for an opponent

var SEEN_KEY = 'dxdash_ranked_seen';

export function isRankedActive() {
  return !!_match;
}

/** True while looking for an opponent. */
export function isSearching() {
  return !!_search;
}

export function getRankedMatch() {
  return _match;
}

function el(tag, className, text) {
  var e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The league chip on the home screen. */
export function refreshHomeBadge(btn) {
  if (!btn) return;
  if (!ranked.isAvailable()) { btn.hidden = true; return; }
  function draw(t) {
    var l = getLeague(t);
    btn.textContent = l.icon + ' ' + tierName(t) + ' · 🏆 ' + t;
    btn.hidden = false;
  }
  draw(getCachedTrophies());
  ranked.myStats().then(function (s) { if (s.ok) draw(s.trophies); });
}

// ---------- onboarding tooltip ----------

/** Show a brief explanation the first time a player opens Ranked. Dismissed by tapping or by playing. */
function showOnboardingTooltip(container) {
  try { if (localStorage.getItem(SEEN_KEY)) return; } catch (e) { return; }
  var tip = el('div', 'rk-onboarding');
  tip.style.cssText = 'padding:12px 14px;margin:0 0 10px;background:rgba(255,210,74,0.12);border:1px solid var(--accent-gold,#ffd24a);border-radius:10px;text-align:center';
  var text = el('p', null, 'Ranked matches pair you with a random opponent near your trophy level. Win to earn trophies and climb the leagues. Matches last 90 seconds.');
  text.style.cssText = 'font-size:13px;margin:0 0 6px;line-height:1.4;color:var(--text-primary,#fff)';
  tip.appendChild(text);
  var dismiss = el('button', 'btn btn-outline btn-sm', 'Got it');
  dismiss.type = 'button';
  dismiss.addEventListener('click', function () {
    tip.remove();
    try { localStorage.setItem(SEEN_KEY, '1'); } catch (e) { /* storage full */ }
  });
  tip.appendChild(dismiss);
  container.appendChild(tip);
  // Also mark as seen when the player starts a match (the flag is set once below in mountRankedScreen)
}

function markOnboardingSeen() {
  try { localStorage.setItem(SEEN_KEY, '1'); } catch (e) { /* storage full */ }
}

// ---------- the league header ----------

/** Fill `box` with the player's league card. */
export function renderLeagueCard(box, stats) {
  box.textContent = '';
  var trophies = stats ? stats.trophies : getCachedTrophies();
  var league = getLeague(trophies);
  var progress = tierProgress(trophies);

  var top = el('div', 'rk-top');
  top.appendChild(el('div', 'rk-badge', league.icon));
  var names = el('div', 'rk-names');
  names.appendChild(el('div', 'rk-league', tierName(trophies)));
  names.appendChild(el('div', 'rk-trophies', '🏆 ' + trophies));
  top.appendChild(names);
  box.appendChild(top);

  var bar = el('div', 'rk-bar');
  var fill = el('span');
  fill.style.width = Math.round(progress.fraction * 100) + '%';
  bar.appendChild(fill);
  box.appendChild(bar);
  box.appendChild(el('div', 'rk-next', progress.next
    ? progress.needed + ' 🏆 to ' + progress.next.icon + ' ' + progress.next.name
    : 'Top league. Defend your crown.'));

  box.appendChild(el('div', 'rk-rules', 'At your level: ' + describeLeagueRules(trophies)));
  if (progress.next) {
    box.appendChild(el('div', 'rk-rules rk-rules-next', (progress.next.promotion ? 'Next league: ' : 'Next step: ') + describeLeagueRules(progress.next.min)));
  }
  if (stats) {
    box.appendChild(el('div', 'rk-record', stats.wins + ' wins · ' + stats.losses + ' losses'));
  }
}

/** Load the stats and draw the card (shows cached trophies first). */
export function mountLeagueCard(box) {
  track('ranked_event', { action: 'viewed' });
  renderLeagueCard(box, null);
  ranked.settleStale();
  ranked.myStats().then(function (s) {
    if (s.ok && box.isConnected !== false) renderLeagueCard(box, s);
  });
}

export function mountTopPlayers(box) {
  box.textContent = 'Loading…';
  ranked.top(20).then(function (r) {
    box.textContent = '';
    if (!r.ok) { box.textContent = r.error; return; }
    if (!r.players.length) { box.textContent = 'No ranked matches played yet. Be the first!'; return; }
    r.players.forEach(function (p, i) {
      var row = el('div', 'rk-row');
      row.appendChild(el('span', 'rk-pos', '#' + (i + 1)));
      row.appendChild(el('span', 'rk-name', getLeague(p.trophies).icon + ' ' + p.name));
      row.appendChild(el('span', 'rk-score', '🏆 ' + p.trophies));
      box.appendChild(row);
    });
  });
}

// ---------- weekly trophy board ----------

/** The current ISO week key (same format as the score board's season). */
function currentWeekKey() {
  var d = new Date();
  var day = d.getDay() || 7;
  d.setDate(d.getDate() + 4 - day);
  var yearStart = new Date(d.getFullYear(), 0, 1);
  var weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return d.getFullYear() + '-W' + (weekNo < 10 ? '0' : '') + weekNo;
}

/** Mount the weekly trophy board from ranked_weekly_top. */
export function mountWeeklyTrophyBoard(box) {
  box.textContent = 'Loading…';
  var client = leaderboard.getClient();
  if (!client) { box.textContent = 'Not connected.'; return; }
  var week = currentWeekKey();
  client.rpc('ranked_weekly_top', { p_week: week, p_limit: 30 }).then(function (res) {
    box.textContent = '';
    if (res.error) { box.textContent = 'Could not load the weekly board.'; return; }
    var rows = res.data || [];
    if (!rows.length) { box.textContent = 'No ranked matches settled this week yet.'; return; }
    rows.forEach(function (p, i) {
      var row = el('div', 'rk-row');
      var medal = i < 3 ? ['🥇', '🥈', '🥉'][i] : '#' + (i + 1);
      row.appendChild(el('span', 'rk-pos', medal));
      row.appendChild(el('span', 'rk-name', getLeague(p.trophies).icon + ' ' + p.player_name));
      var delta = p.net_trophies || 0;
      row.appendChild(el('span', 'rk-score', (delta >= 0 ? '+' : '') + delta + ' 🏆'));
      box.appendChild(row);
    });
  }).catch(function () { box.textContent = 'Could not load the weekly board.'; });
}

// ---------- score boards (from the existing leaderboard views) ----------

function mountScoreBoard(box, period) {
  box.textContent = 'Loading…';
  leaderboard.getTopScores({ mode: 'mp_highscore', period: period, limit: 30 }).then(function (scores) {
    box.textContent = '';
    if (!scores.length) { box.textContent = period === 'week' ? 'No scores this week yet.' : 'No scores yet.'; return; }
    scores.forEach(function (s, i) {
      var row = el('div', 'rk-row');
      var medal = i < 3 ? ['🥇', '🥈', '🥉'][i] : '#' + (i + 1);
      row.appendChild(el('span', 'rk-pos', medal));
      row.appendChild(el('span', 'rk-name', s.player_name));
      row.appendChild(el('span', 'rk-score', Number(s.score).toLocaleString()));
      if (s.best_streak) {
        var streak = el('span', 'rk-streak', '🔥 ' + s.best_streak);
        streak.style.cssText = 'font-size:11px;color:var(--text-muted)';
        row.appendChild(streak);
      }
      box.appendChild(row);
    });
  });
}

// ---------- the full ranked screen ----------

/**
 * Mount the ranked screen: onboarding, league card, Find Match, boards.
 * @param {HTMLElement} container
 */
export function mountRankedScreen(container) {
  container.textContent = '';
  track('ranked_event', { action: 'screen_opened' });

  // Onboarding tooltip (shown once)
  showOnboardingTooltip(container);

  // League card
  var card = el('div', 'rk-card');
  container.appendChild(card);
  mountLeagueCard(card);

  // Find Ranked Match button (placeholder: wired by main.js)
  var findBtn = el('button', 'btn btn-primary btn-block', '⚔️ Find Ranked Match');
  findBtn.type = 'button';
  findBtn.id = 'rankedScreenFindBtn';
  findBtn.style.cssText = 'margin:10px 0';
  container.appendChild(findBtn);

  // Board tabs
  var boardTabs = el('div', 'rk-board-tabs');
  boardTabs.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin:12px 0 6px';
  var boards = [
    { key: 'trophies_all', label: '🏆 Trophies (all time)' },
    { key: 'trophies_week', label: '🏆 Trophies (this week)' },
    { key: 'scores_week', label: '📊 Versus scores (this week)' },
    { key: 'scores_all', label: '📊 Versus scores (all time)' }
  ];
  var boardBox = el('div', 'rk-board-box');
  var currentBoard = 'trophies_all';

  function selectBoard(key) {
    currentBoard = key;
    boardBox.textContent = '';
    [].forEach.call(boardTabs.children, function (b) {
      b.classList.toggle('btn-primary', b.getAttribute('data-board') === key);
      b.classList.toggle('btn-outline', b.getAttribute('data-board') !== key);
      b.setAttribute('aria-selected', b.getAttribute('data-board') === key ? 'true' : 'false');
    });
    if (key === 'trophies_all') mountTopPlayers(boardBox);
    else if (key === 'trophies_week') mountWeeklyTrophyBoard(boardBox);
    else if (key === 'scores_week') mountScoreBoard(boardBox, 'week');
    else if (key === 'scores_all') mountScoreBoard(boardBox, 'all');
  }

  boards.forEach(function (b) {
    var btn = el('button', 'btn btn-sm ' + (b.key === currentBoard ? 'btn-primary' : 'btn-outline'), b.label);
    btn.type = 'button';
    btn.setAttribute('data-board', b.key);
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', b.key === currentBoard ? 'true' : 'false');
    btn.addEventListener('click', function () { selectBoard(b.key); });
    boardTabs.appendChild(btn);
  });

  container.appendChild(boardTabs);
  container.appendChild(boardBox);
  selectBoard(currentBoard);
}

// ---------- finding a match ----------

function stopSearch() {
  if (!_search) return;
  clearInterval(_search.poll);
  clearTimeout(_search.timeout);
  clearTimeout(_search.connectTimeout);
  _search.cancelled = true;
  _search = null;
}

/**
 * Look for a random opponent.
 * deps: { client, configure(client, content), onBack(), cardPoolHash(), startMatch(config) }
 */
export function startRankedSearch(deps, content) {
  var client = deps.client;
  stopSearch();
  _match = null;
  _search = { cancelled: false, poll: null, timeout: null, connectTimeout: null, started: false };
  var search = _search;

  // Mark onboarding as seen when the player starts searching
  markOnboardingSeen();

  // Once an opponent is found, the search timeout no longer applies (it
  // stands down as soon as _match is set), and nothing else used to watch
  // the connection: if the peer link never formed, the player sat on
  // "Connecting…" forever with no cancel button. This timer is the exit
  // for that state; it stands down as soon as the peer connects.
  function armConnectTimeout() {
    clearTimeout(search.connectTimeout);
    search.connectTimeout = setTimeout(function () {
      if (search.cancelled || search.started || !_match) return;
      cancelRanked(client, deps, 'Could not connect to your opponent. Please try again.');
    }, CONNECT_TIMEOUT_MS);
  }

  function show(text, withCancel, isError) {
    content.textContent = '';
    var line = el('div', 'mp-status', text);
    if (isError) line.style.color = 'var(--accent-red)';
    content.appendChild(line);
    if (withCancel) {
      var cancel = el('button', 'btn btn-outline btn-block', 'Cancel');
      cancel.type = 'button';
      cancel.addEventListener('click', function () { cancelRanked(client, deps); });
      content.appendChild(cancel);
    }
  }

  function installMatchHandlers() {
    var started = false;
    client.onConnected = function () {
      stopPolling();
      // Connected: the connect timer has done its job. The ready exchange
      // from here is quick, and the waiting states keep a Cancel button.
      clearTimeout(search.connectTimeout);
      show('⚔️ Opponent connected! Get ready…', true);
      if (client.isHost) client.setMode('mp_highscore', { timeLimitSeconds: MATCH_SECONDS });
      client.sendReady(true);
    };
    // The host may be connected before its next poll has told it who the match is
    function ensureMatch() {
      if (_match) return Promise.resolve(_match);
      return ranked.pollMatch().then(function (p) {
        if (p.ok && p.matched) _match = { matchId: p.matchId, own: p.ownTrophies, opp: p.opponentTrophies, role: 'host' };
        return _match;
      });
    }
    client.onReadyState = function (state) {
      if (state.localReady && state.opponentReady && client.isHost && !started) {
        started = true;
        search.started = true;
        clearTimeout(search.connectTimeout);
        ensureMatch().then(function (match) {
          if (!match) {
            started = false;
            show('Could not confirm the match with the server. Please try again.', false, true);
            return;
          }
          var avg = Math.round((match.own + match.opp) / 2);
          var cfg = client.sendMatchConfig({
            mode: 'mp_highscore',
            startAt: Date.now() + 2500,
            seed: Math.floor(Math.random() * 2147483646) + 1,
            subjects: [],
            cardPoolHash: deps.cardPoolHash(),
            modeConfig: { timeLimitSeconds: MATCH_SECONDS, leagueTrophies: avg, ranked: true }
          });
          client.sendMatchStart();
          deps.startMatch({ startAt: cfg.startAt, mode: cfg.mode, config: cfg.modeConfig });
        });
      } else if (!started) {
        show('Waiting for your opponent…', true);
      }
    };
  }

  function stopPolling() {
    clearInterval(search.poll);
    clearTimeout(search.timeout);
  }

  show('Opening a room…', true);
  deps.configure(client, content);
  client.hostGame(function (code) {
    if (search.cancelled) return;
    show('Finding an opponent near your level…', true);
    track('multiplayer_event', { action: 'queued', mode: 'versus' });
    ranked.findMatch(code).then(function (r) {
      if (search.cancelled) return;
      if (r.ok) track('multiplayer_event', { action: 'match_found', mode: 'versus' });
      if (!r.ok) {
        client.disconnect();
        show(r.error, false, true);
        return;
      }
      if (r.role === 'guest') {
        // Someone was already waiting: join their room instead of ours.
        _match = { matchId: r.matchId, own: r.ownTrophies, opp: r.opponentTrophies, role: 'guest' };
        installMatchHandlers();
        show('Opponent found! Connecting…', true);
        armConnectTimeout();
        client.joinGame(r.roomCode);
        return;
      }
      // Nobody yet: keep our room open and wait to be matched.
      installMatchHandlers();
      search.poll = setInterval(function () {
        ranked.pollMatch().then(function (p) {
          if (search.cancelled || !p.ok || !p.matched) return;
          clearInterval(search.poll);
          _match = { matchId: p.matchId, own: p.ownTrophies, opp: p.opponentTrophies, role: 'host' };
          show('Opponent found! Connecting…', true);
          armConnectTimeout();
        });
      }, POLL_MS);
      search.timeout = setTimeout(function () {
        if (search.cancelled || _match) return;
        cancelRanked(client, deps, 'No opponent found right now. Try again in a moment, or host a game for a friend.');
      }, SEARCH_TIMEOUT_MS);
    });
  });
}

export function cancelRanked(client, deps, message) {
  stopSearch();
  ranked.cancel();
  _match = null;
  try { client.disconnect(); } catch (e) { /* already closed */ }
  if (deps.onBack) deps.onBack(message);
}

// ---------- the results card ----------

/**
 * Tell the server how the match ended and show the trophy card.
 * @param {'win'|'loss'|'draw'} outcome
 */
export function finishRankedMatch(outcome) {
  var match = _match;
  if (!match) return Promise.resolve(null);
  _match = null;
  stopSearch();
  track('multiplayer_event', { action: 'ended', mode: 'versus', result: outcome === 'win' || outcome === 'loss' || outcome === 'draw' ? outcome : 'none' });
  return ranked.report(match.matchId, outcome).then(function (r) {
    if (r && r.ok && typeof r.delta === 'number' && r.delta !== 0) {
      // 'promoted' and 'demoted' mean the tier changed (the same test the
      // result card uses), not any trophy movement at all.
      var beforeT = Math.max(0, (r.trophies || 0) - r.delta);
      if (tierStep(r.trophies) > tierStep(beforeT)) track('ranked_event', { action: 'promoted', trophies: r.trophies });
      else if (tierStep(r.trophies) < tierStep(beforeT)) track('ranked_event', { action: 'demoted', trophies: r.trophies });
    }
    var _gs = null;
    try {
      var _streak = storage.getStreakStatus();
      _gs = { streak: _streak.streak };
    } catch (e) { /* storage not available */ }
    showResultCard(outcome, match, r, _gs);
    if (r.ok && !r.settled) waitForSettlement(outcome, match);
    return r;
  });
}

// The other player has not confirmed yet: check back until the match is
// settled. Settlement is asked about directly (re-reporting the same
// outcome is idempotent, and ranked_report returns the stored delta), not
// inferred from the trophy count moving: a settlement worth zero (a draw,
// a loss at the league floor) never moves the count and used to poll the
// full twenty tries and give up.
function waitForSettlement(outcome, match) {
  var tries = 0;
  var timer = setInterval(function () {
    tries++;
    if (tries > 20 || !document.getElementById('rankedResult')) { clearInterval(timer); return; }
    ranked.settleStale();
    ranked.report(match.matchId, outcome).then(function (r) {
      if (!r || !r.ok || !r.settled) return;
      clearInterval(timer);
      var _gs2 = null;
      try { var _st2 = storage.getStreakStatus(); _gs2 = { streak: _st2.streak }; } catch (e) { /* ignore */ }
      showResultCard(outcome, match, { ok: true, settled: true, delta: r.delta, trophies: r.trophies }, _gs2);
    });
  }, 3000);
}

function showResultCard(outcome, match, result, gameStats) {
  var old = document.getElementById('rankedResult');
  if (old) old.remove();
  var overlay = el('div', 'rk-result');
  overlay.id = 'rankedResult';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', 'Ranked match result');
  var card = el('div', 'rk-result-card rk-' + outcome);

  card.appendChild(el('div', 'rk-result-title', outcome === 'win' ? 'VICTORY!' : outcome === 'loss' ? 'DEFEAT' : 'DRAW'));

  if (!result.ok) {
    card.appendChild(el('div', 'rk-result-sub', 'Could not record this match: ' + result.error));
  } else if (!result.settled) {
    card.appendChild(el('div', 'rk-result-sub', 'Waiting for your opponent to confirm. Your trophies will update shortly.'));
  } else {
    var before = Math.max(0, result.trophies - result.delta);
    var delta = el('div', 'rk-delta', result.delta === 0 ? 'No change' : (result.delta > 0 ? '+' : '') + result.delta + ' 🏆');
    card.appendChild(delta);
    var total = el('div', 'rk-total', '🏆 ' + before);
    card.appendChild(total);
    countUp(total, before, result.trophies);
    var oldStep = tierStep(before);
    var newStep = tierStep(result.trophies);
    var league = getLeague(result.trophies);
    if (newStep > oldStep) {
      card.appendChild(el('div', 'rk-promo', '🎉 PROMOTED to ' + league.icon + ' ' + tierName(result.trophies) + '!'));
      card.appendChild(el('div', 'rk-result-sub', 'New rules: ' + describeLeagueRules(result.trophies)));
    } else {
      card.appendChild(el('div', 'rk-result-sub', league.icon + ' ' + tierName(result.trophies)));
    }
  }

  // Compact session summary line
  if (gameStats) {
    var sumLine = el('div', 'rk-result-summary');
    sumLine.style.cssText = 'font-size:11px;color:var(--text-muted);margin:6px 0;text-align:center';
    var parts = [];
    if (typeof gameStats.total === 'number') parts.push(gameStats.total + ' questions');
    if (typeof gameStats.accuracy === 'number') parts.push(gameStats.accuracy + '% correct');
    if (typeof gameStats.streak === 'number') parts.push('🔥 ' + gameStats.streak + 'd streak');
    if (gameStats.retention && gameStats.retention.length) {
      gameStats.retention.forEach(function (sr) {
        parts.push(sr.subject + ' ' + Math.round(sr.retention * 100) + '% remembered');
      });
    }
    if (parts.length) {
      sumLine.textContent = parts.join('  ·  ');
      card.appendChild(sumLine);
    }
  }

  // Sound for the result (a fanfare for a promotion)
  var heard = result.ok && result.settled ? (tierStep(result.trophies) > tierStep(Math.max(0, result.trophies - result.delta)) ? 'promotion' : outcome === 'win' ? 'trophy_win' : outcome === 'loss' ? 'trophy_loss' : null) : (outcome === 'win' ? 'trophy_win' : outcome === 'loss' ? 'trophy_loss' : null);
  if (heard) audio.play(heard);

  // Let the rest of the app celebrate and refresh its league chip
  var promoted = result.ok && result.settled && tierStep(result.trophies) > tierStep(Math.max(0, result.trophies - result.delta));
  document.dispatchEvent(new CustomEvent('dx:ranked-updated', { detail: { outcome: outcome, promoted: promoted, settled: !!(result.ok && result.settled) } }));

  var close = el('button', 'btn btn-primary btn-block', 'Continue');
  close.type = 'button';
  close.addEventListener('click', function () { overlay.remove(); });
  card.appendChild(close);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

function countUp(node, from, to) {
  if (from === to || typeof requestAnimationFrame !== 'function') { node.textContent = '🏆 ' + to; return; }
  var start = null;
  function step(ts) {
    if (start === null) start = ts;
    var t = Math.min(1, (ts - start) / 900);
    node.textContent = '🏆 ' + Math.round(from + (to - from) * t);
    if (t < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}
