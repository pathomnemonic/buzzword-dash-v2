/**
 * ankifilterui.js — the "pick what to import" panel shown after an Anki file has been read.
 *
 * A searchable tag tree (split on "::") with counts and tri-state checkboxes, quick filter chips, toggles for
 * suspended / buried / extra-field notes, and a live count of how many cards will be imported.
 *
 * Everything shown comes from the deck file, which is untrusted: it is only ever put on the page with textContent
 * (never innerHTML).
 */

import { askPersistent } from './cardstore.js';
import { copyText } from './platform.js';
import {
  buildTagTree, buildTagTreeAsync, searchTree, createSelection, setIds, selectAll, eligibleMask, stateOf, chosenIds,
  presetsFor, applyPresets, estimateBytes, UNTAGGED
} from './ankitags.js';

var ROWS_PER_LEVEL = 150;
var MAX_ROWS_TOTAL = 400;   // rows on the page at once, however many tags match (20,000 tag levels is normal for a big deck)
var ASYNC_ABOVE = 4000;     // decks bigger than this build their tag tree in slices, with a progress bar
var WARN_BYTES = 3.5 * 1024 * 1024; // localStorage fallback: about 5 MB per site, and it holds the save data too
var SAMPLE_COUNT = 5;       // how many cards to show in the preview sample

var C = {
  muted: 'var(--text-secondary, #aaa)',
  gold: 'var(--accent-gold, #ffd54f)',
  green: 'var(--accent-green, #44ff88)',
  red: 'var(--accent-red, #ff4466)',
  line: 'rgba(187,102,255,.25)'
};

function h(tag, o) {
  o = o || {};
  var e = document.createElement(tag);
  if (o.text !== undefined) e.textContent = o.text;
  if (o.className) e.className = o.className;
  if (o.type) e.type = o.type;
  if (o.style) Object.keys(o.style).forEach(function (k) { e.style[k] = o.style[k]; });
  if (o.attrs) Object.keys(o.attrs).forEach(function (k) { e.setAttribute(k, o.attrs[k]); });
  (o.kids || []).forEach(function (k) { if (k) e.appendChild(k); });
  return e;
}

function fmtN(n) { return Number(n).toLocaleString('en-US'); }
function fmtMB(bytes) { return (bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0) + ' MB'; }

/**
 * Assemble a plain text error log for the Copy error log button (panel route).
 * @param {object} o
 * @returns {string}
 */
function assemblePanelErrorLog(o) {
  var lines = ['PathoMnemonic Dx Dash: import error log'];
  if (o.fileName) lines.push('File: ' + o.fileName);
  if (o.stage) lines.push('Stage: ' + o.stage);
  if (o.friendlyMessage) lines.push('Message: ' + o.friendlyMessage);
  if (o.warnings && o.warnings.length) {
    lines.push('');
    lines.push('Warnings (' + o.warnings.length + '):');
    o.warnings.forEach(function (w, i) { lines.push((i + 1) + '. ' + w); });
  }
  return lines.join('\n');
}

/**
 * Render the detected fields section.
 * @param {Array<{name: string, fields: string[]}>} noteTypes
 * @param {object|null} detectedShape - from parseDelimitedText
 * @returns {HTMLElement|null}
 */
function renderFieldsInfo(noteTypes, detectedShape) {
  var wrap = h('div', { className: 'anki-fields', style: { fontSize: '11px', color: C.muted, lineHeight: '1.5', margin: '6px 0 8px', padding: '6px 8px', border: '1px solid ' + C.line, borderRadius: '8px' } });

  if (noteTypes && noteTypes.length > 0) {
    var hasAnyFields = noteTypes.some(function (nt) { return nt.fields && nt.fields.length > 0; });
    if (hasAnyFields) {
      wrap.appendChild(h('div', { text: 'Detected fields:', style: { fontWeight: '600', marginBottom: '2px' } }));
      noteTypes.forEach(function (nt) {
        if (!nt.fields || !nt.fields.length) return;
        if (noteTypes.length > 1) {
          wrap.appendChild(h('div', { text: nt.name || '(unnamed note type)', style: { fontWeight: '600', marginTop: '4px' } }));
        }
        nt.fields.forEach(function (fname, idx) {
          var role = idx === 0 ? ' (front)' : (idx === 1 ? ' (back)' : ' (extra)');
          wrap.appendChild(h('div', { text: (idx + 1) + '. ' + fname + role, style: { paddingLeft: '8px' } }));
        });
      });
    } else {
      // Note type names but no field names
      wrap.appendChild(h('div', { text: 'Note types: ' + noteTypes.map(function (nt) { return nt.name || '(unnamed)'; }).join(', ') }));
      wrap.appendChild(h('div', { text: 'Field names could not be read. Field 1 is the front, field 2 the back, fields 3+ are extra teaching text.' }));
    }
    return wrap;
  }

  if (detectedShape) {
    wrap.appendChild(h('div', { text: 'Detected format:', style: { fontWeight: '600', marginBottom: '2px' } }));
    wrap.appendChild(h('div', { text: 'Delimiter: ' + detectedShape.delimiter + (detectedShape.hasDirectives ? ' (from Anki directives)' : ' (auto detected)') }));
    if (detectedShape.droppedColumns && detectedShape.droppedColumns.length) {
      wrap.appendChild(h('div', { text: 'Anki metadata columns dropped: ' + detectedShape.droppedColumns.join(', ') }));
    }
    wrap.appendChild(h('div', { text: 'Column 1 is the front, column 2 the back, further columns are extra teaching text.' }));
    return wrap;
  }

  // Positional fallback: no note types and no detected shape
  wrap.appendChild(h('div', { text: 'Field 1 is the front, field 2 the back, fields 3+ are extra teaching text.' }));
  return wrap;
}

/**
 * Render a sample of up to SAMPLE_COUNT cards.
 * @param {object[]} records
 * @returns {HTMLElement|null}
 */
function renderSample(records) {
  if (!records || !records.length) return null;
  var wrap = h('div', { className: 'anki-sample', style: { fontSize: '11px', color: C.muted, lineHeight: '1.5', margin: '6px 0 8px' } });
  wrap.appendChild(h('div', { text: 'Sample cards:', style: { fontWeight: '600', marginBottom: '2px' } }));
  var count = Math.min(records.length, SAMPLE_COUNT);
  for (var i = 0; i < count; i++) {
    var r = records[i];
    var front = (r.front || '').slice(0, 70);
    var back = (r.back || '').slice(0, 50);
    wrap.appendChild(h('div', { text: '\u2022 ' + front + '  \u2192  ' + back, style: { paddingLeft: '4px' } }));
  }
  return wrap;
}

/**
 * Render warning detail: first 3 shown, all in a scrollable log.
 * @param {HTMLElement} parent
 * @param {string[]} warnings
 * @param {string[]} [parseWarnings] - additional parse warnings to merge
 */
function renderWarnings(parent, warnings, parseWarnings) {
  var all = (parseWarnings || []).concat(warnings || []);
  if (!all.length) return;
  var shown = Math.min(all.length, 3);
  for (var i = 0; i < shown; i++) {
    parent.appendChild(h('div', { text: all[i], style: { fontSize: '11px', color: C.gold, lineHeight: '1.5' } }));
  }
  if (all.length > 1) {
    var log = h('div', {
      className: 'anki-warning-log',
      style: {
        maxHeight: '120px', overflowY: 'auto', fontSize: '11px', color: C.gold,
        border: '1px solid ' + C.line, borderRadius: '6px', padding: '6px',
        marginTop: '4px', lineHeight: '1.5', whiteSpace: 'pre-wrap'
      },
      attrs: { 'aria-label': 'All warnings' }
    });
    log.textContent = all.join('\n');
    parent.appendChild(log);
  }
}

/**
 * Render a Copy error log button into the given parent.
 * @param {HTMLElement} parent
 * @param {object} logData - passed to assemblePanelErrorLog
 * @param {HTMLElement} resultEl - for status feedback
 */
function renderPanelCopyErrorLogButton(parent, logData, resultEl) {
  var btn = h('button', { type: 'button', className: 'btn btn-outline btn-sm', text: 'Copy error log', style: { marginTop: '6px' }, attrs: { 'data-role': 'copy-error-log' } });
  btn.addEventListener('click', async function () {
    var logText = assemblePanelErrorLog(logData);
    var ok = await copyText(logText);
    if (ok) {
      resultEl.textContent = 'Error log copied.';
      resultEl.style.color = C.green;
    } else {
      // Fallback: put the text into the scrollable log so the user can select it
      var fallback = parent.querySelector('.anki-warning-log');
      if (fallback) {
        fallback.textContent = logText;
        fallback.scrollTop = 0;
        try { var range = document.createRange(); range.selectNodeContents(fallback); var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range); } catch (e) { /* best effort */ }
        resultEl.textContent = 'Could not copy automatically. The error log is in the box above: select all and copy.';
        resultEl.style.color = C.red;
      } else {
        resultEl.textContent = 'Could not copy the error log to the clipboard.';
        resultEl.style.color = C.red;
      }
    }
  });
  parent.appendChild(btn);
}

/**
 * @param {HTMLElement} host emptied and filled
 * @param {object} o
 * @param {object[]} o.records parsed cards ({front, back, teach, tags, key, suspended, buried, hasExtra})
 * @param {string[]} [o.warnings]
 * @param {string} [o.title] the file name
 * @param {Array<{name: string, fields: string[]}>} [o.noteTypes]
 * @param {object|null} [o.detectedShape]
 * @param {{count: number, bytes: number, keys: Object<string, boolean>, limit: number, hardLimit: number, setLimit: function(number): number}} o.store
 *        what My Cards holds now: how many cards, how many bytes, which Anki keys, the limit the player allows
 * @param {function(object[], {onProgress: function(number, number)}): Promise<object>} o.onImport
 * @param {function(): void} [o.onClose]
 * @returns {{destroy: function(): void, getState: function(): object}}
 */
export function renderFilterPanel(host, o) {
  var records = o.records;
  if (records.length <= ASYNC_ABOVE) return renderPanel(host, o, buildTagTree(records));

  // A big deck: say what is happening, build the tag tree in slices (the page stays usable), then show the panel
  while (host.firstChild) host.removeChild(host.firstChild);
  var wait = h('div', { attrs: { role: 'status' }, style: { border: '1px solid ' + C.line, borderRadius: '12px', padding: '12px', margin: '10px 0', fontSize: '12px', color: C.muted } });
  wait.appendChild(h('div', { text: 'Found ' + fmtN(records.length) + ' cards. Sorting out the tags\u2026', style: { marginBottom: '6px' } }));
  var bar = h('progress', { attrs: { max: '100', value: '0', 'aria-label': 'Preparing tags' }, style: { width: '100%' } });
  wait.appendChild(bar);
  host.appendChild(wait);
  var inner = null;
  var gone = false;
  buildTagTreeAsync(records, {
    onProgress: function (d, n) { bar.value = Math.round(d / n * 100); },
    isCancelled: function () { return gone; }
  }).then(function (tree) {
    if (gone || !tree) return;
    inner = renderPanel(host, o, tree);
  }, function (e) {
    if (gone) return;
    while (host.firstChild) host.removeChild(host.firstChild);
    host.appendChild(h('div', { text: 'Could not prepare the tags: ' + ((e && e.message) || String(e)), style: { color: C.red, fontSize: '12px' } }));
  });
  return {
    destroy: function () { gone = true; if (inner) inner.destroy(); else while (host.firstChild) host.removeChild(host.firstChild); },
    getState: function () { return inner ? inner.getState() : { selected: 0, total: records.length, chips: [], filters: {}, preparing: true }; }
  };
}

function renderPanel(host, o, tree) {
  var records = o.records;
  var store = o.store || { count: 0, bytes: 0, keys: {}, limit: 5000, hardLimit: 50000, mode: 'ls', setLimit: function (n) { return n; } };
  while (host.firstChild) host.removeChild(host.firstChild);

  var presets = presetsFor(records);
  var activeChips = [];
  var sel = createSelection(records.length, true);
  var counts = { suspended: 0, buried: 0, extra: 0, tagged: records.length - tree.untagged.length };
  records.forEach(function (r) { if (r.suspended) counts.suspended++; if (r.buried) counts.buried++; if (r.hasExtra) counts.extra++; });
  var filters = { skipSuspended: counts.suspended > 0, skipBuried: false, onlyExtra: false };
  var mask = eligibleMask(records, filters);
  var expanded = Object.create(null);
  var query = '';
  var rowRefs = [];
  var busy = false;
  var destroyed = false;

  var box = h('div', { className: 'anki-filter', style: { border: '1px solid ' + C.line, borderRadius: '12px', padding: '12px', margin: '10px 0', background: 'rgba(20,10,50,.35)' } });
  box.appendChild(h('div', { text: 'Found ' + fmtN(records.length) + ' card' + (records.length === 1 ? '' : 's') + (o.title ? ' in ' + o.title : ''), style: { fontWeight: '700', fontSize: '14px' } }));
  box.appendChild(h('div', {
    text: fmtN(counts.tagged) + ' tagged' + (counts.suspended ? ' \u00B7 ' + fmtN(counts.suspended) + ' suspended' : '') + (counts.buried ? ' \u00B7 ' + fmtN(counts.buried) + ' buried' : '') + (counts.extra ? ' \u00B7 ' + fmtN(counts.extra) + ' with extra fields' : '') + '. Pick what you want below; it is read on this device only.',
    style: { fontSize: '11px', color: C.muted, margin: '2px 0 8px', lineHeight: '1.5' }
  }));
  if (o.warnings && o.warnings.length) {
    box.appendChild(h('div', { text: o.warnings.slice(0, 2).join(' '), style: { fontSize: '11px', color: C.gold, marginBottom: '8px' } }));
  }

  // ----- detected fields -----
  var fieldsEl = renderFieldsInfo(o.noteTypes || [], o.detectedShape || null);
  if (fieldsEl) box.appendChild(fieldsEl);

  // ----- card sample -----
  var sampleEl = renderSample(records);
  if (sampleEl) box.appendChild(sampleEl);

  // ----- quick filters -----
  var chipEls = {};
  if (presets.length) {
    var groups = [['exam', 'Exam'], ['subject', 'Subject / system'], ['resource', 'Resource']];
    groups.forEach(function (g) {
      var inGroup = presets.filter(function (p) { return p.group === g[0]; });
      if (!inGroup.length) return;
      var row = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', margin: '4px 0' } });
      row.appendChild(h('span', { text: g[1] + ':', style: { fontSize: '11px', color: C.muted, minWidth: '56px' } }));
      inGroup.forEach(function (p) {
        var b = h('button', { type: 'button', className: 'btn btn-outline btn-sm', text: p.label + ' (' + fmtN(p.count) + ')', attrs: { 'aria-pressed': 'false', 'data-preset': p.id }, style: { padding: '4px 8px', fontSize: '11px' } });
        b.addEventListener('click', function () {
          var at = activeChips.indexOf(p.id);
          if (at >= 0) activeChips.splice(at, 1); else activeChips.push(p.id);
          if (activeChips.length) sel = applyPresets(records, presets, activeChips); else selectAll(sel, true);
          refreshAll();
        });
        chipEls[p.id] = b;
        row.appendChild(b);
      });
      box.appendChild(row);
    });
  }

  // ----- toggles -----
  var toggles = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '12px', margin: '8px 0', fontSize: '12px' } });
  function addToggle(key, text, n, on) {
    if (!n) return;
    var lab = h('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' } });
    var cb = h('input', { type: 'checkbox', attrs: { 'data-filter': key } });
    cb.checked = on;
    cb.addEventListener('change', function () { filters[key] = cb.checked; mask = eligibleMask(records, filters); refreshAll(); });
    lab.appendChild(cb);
    lab.appendChild(h('span', { text: text + ' (' + fmtN(n) + ')' }));
    toggles.appendChild(lab);
  }
  addToggle('skipSuspended', 'Skip suspended notes', counts.suspended, filters.skipSuspended);
  addToggle('skipBuried', 'Skip buried notes', counts.buried, filters.skipBuried);
  addToggle('onlyExtra', 'Only notes with extra fields', counts.extra, filters.onlyExtra);
  if (toggles.childNodes.length) box.appendChild(toggles);

  // ----- tag tree -----
  var hasTree = tree.root.kids.length > 0;
  var searchEl = null;
  var treeEl = h('div', { attrs: { role: 'tree', 'aria-label': 'Tags' }, style: { maxHeight: '320px', overflowY: 'auto', border: '1px solid ' + C.line, borderRadius: '8px', padding: '6px', marginTop: '6px', fontSize: '12px' } });
  var bar = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' } });
  if (hasTree) {
    searchEl = h('input', { type: 'search', attrs: { placeholder: 'Search tags\u2026', 'aria-label': 'Search tags' }, style: { flex: '1', minWidth: '120px', padding: '6px 8px', borderRadius: '8px', background: 'rgba(20,10,50,.6)', color: 'var(--text-primary, #fff)', border: '1px solid ' + C.line, fontSize: '12px' } });
    var tmr = null;
    searchEl.addEventListener('input', function () {
      clearTimeout(tmr);
      tmr = setTimeout(function () { query = searchEl.value; renderTree(); refreshSummary(); }, 200);
    });
    bar.appendChild(searchEl);
  }
  var allBtn = h('button', { type: 'button', className: 'btn btn-outline btn-sm', text: 'Select all' });
  var noneBtn = h('button', { type: 'button', className: 'btn btn-outline btn-sm', text: 'Select none' });
  var matchBtn = h('button', { type: 'button', className: 'btn btn-outline btn-sm', text: 'Select matches', style: { display: 'none' } });
  allBtn.addEventListener('click', function () { selectAll(sel, true); activeChips = []; refreshAll(); });
  noneBtn.addEventListener('click', function () { selectAll(sel, false); activeChips = []; refreshAll(); });
  matchBtn.addEventListener('click', function () {
    var found = searchTree(tree, query).matched;
    selectAll(sel, false);
    found.forEach(function (n) { setIds(sel, n.ids, true); });
    activeChips = [];
    refreshAll();
  });
  bar.appendChild(allBtn); bar.appendChild(noneBtn); bar.appendChild(matchBtn);
  box.appendChild(bar);
  if (!hasTree) box.appendChild(h('div', { text: 'This file has no tags, so everything is imported together.', style: { fontSize: '11px', color: C.muted, marginTop: '6px' } }));
  else box.appendChild(treeEl);

  function checkRow(ids, label, count, depth, expandable, path, isOpen) {
    var st = stateOf(ids, sel, mask);
    var row = h('div', { attrs: { role: 'treeitem', 'aria-level': String(depth + 1) }, style: { display: 'flex', alignItems: 'center', gap: '6px', padding: '3px 2px 3px ' + (depth * 14) + 'px', opacity: st.total === 0 ? '0.45' : '1' } });
    if (expandable) row.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    var tw = h('button', { type: 'button', text: expandable ? (isOpen ? '\u25BE' : '\u25B8') : '', attrs: { 'aria-label': expandable ? (isOpen ? 'Collapse ' : 'Expand ') + label : '', tabindex: expandable ? '0' : '-1' }, style: { width: '22px', height: '22px', background: 'none', border: 'none', color: 'inherit', cursor: expandable ? 'pointer' : 'default', padding: '0', flex: 'none' } });
    if (expandable) tw.addEventListener('click', function () { expanded[path] = !isOpen; renderTree(); });
    var cb = h('input', { type: 'checkbox', attrs: { 'aria-label': label } });
    cb.checked = st.state === 'all';
    cb.indeterminate = st.state === 'some';
    cb.addEventListener('change', function () {
      var now = stateOf(ids, sel, mask).state;
      setIds(sel, ids, now !== 'all');
      activeChips = [];
      refreshAll();
    });
    var name = h('span', { text: label, style: { flex: '1', overflowWrap: 'anywhere', cursor: 'pointer' } });
    name.addEventListener('click', function () { cb.click(); });
    var cnt = h('span', { text: fmtN(st.total), style: { color: C.muted, flex: 'none', fontVariantNumeric: 'tabular-nums' } });
    row.appendChild(tw); row.appendChild(cb); row.appendChild(name); row.appendChild(cnt);
    rowRefs.push({ ids: ids, cb: cb, cnt: cnt, row: row });
    return row;
  }

  var rowLimit = ROWS_PER_LEVEL;
  var capped = false;
  function renderTree() {
    if (!hasTree) return;
    rowRefs = [];
    capped = false;
    while (treeEl.firstChild) treeEl.removeChild(treeEl.firstChild);
    var found = searchTree(tree, query);
    matchBtn.style.display = query.trim() ? '' : 'none';
    var rendered = 0;
    if (tree.untagged.length && !query.trim()) { treeEl.appendChild(checkRow(tree.untagged, UNTAGGED, tree.untagged.length, 0, false, '', false)); rendered++; }
    function level(nodes, depth, parent) {
      var shown = 0;
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (found.keep && !found.keep[n.path]) continue;
        if (rendered >= MAX_ROWS_TOTAL) { capped = true; break; }
        if (shown >= rowLimit) {
          var more = h('button', { type: 'button', className: 'btn btn-outline btn-sm', text: 'Show more (' + (nodes.length - i) + ' left)', style: { margin: '2px 0 2px ' + (depth * 14 + 28) + 'px' } });
          more.addEventListener('click', function () { rowLimit += 150; renderTree(); });
          parent.appendChild(more);
          break;
        }
        shown++; rendered++;
        var open = !!expanded[n.path] || (!!found.keep && n.kids.length > 0 && n.kids.some(function (k) { return found.keep[k.path]; }));
        parent.appendChild(checkRow(n.ids, n.name, n.ids.length, depth, n.kids.length > 0, n.path, open));
        if (open && n.kids.length) level(n.kids, depth + 1, parent);
        if (capped) break;
      }
    }
    level(tree.root.kids, 0, treeEl);
    if (capped) treeEl.appendChild(h('div', { text: query.trim() ? 'Many tags match. Type more of the name to narrow the list, or use "Select matches".' : 'More tags are hidden. Open a tag to see what is inside, or search by name.', style: { color: C.gold, padding: '6px' } }));
    if (!rendered && query.trim()) treeEl.appendChild(h('div', { text: 'No tag matches "' + query.trim() + '".', style: { color: C.muted, padding: '6px' } }));
  }

  // ----- footer: live count, storage, import -----
  var summary = h('div', { attrs: { 'aria-live': 'polite' }, style: { marginTop: '10px', fontSize: '13px', fontWeight: '700' } });
  var detail = h('div', { style: { fontSize: '11px', color: C.muted, lineHeight: '1.5', marginTop: '2px' } });
  var limitRow = h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '6px', fontSize: '11px', color: C.muted } });
  var limitSel = h('select', { attrs: { 'aria-label': 'How many cards My Cards may hold' }, style: { padding: '3px 6px', borderRadius: '6px', background: 'rgba(20,10,50,.6)', color: 'var(--text-primary, #fff)', border: '1px solid ' + C.line, fontSize: '11px' } });
  var limitChoices = (store.mode === 'idb' ? [5000, 10000, 25000, 50000, 100000] : [5000, 10000, 20000, 50000]).filter(function (v) { return v <= store.hardLimit; });
  limitChoices.forEach(function (v) {
    var opt = h('option', { text: fmtN(v) });
    opt.value = String(v);
    if (v === store.limit) opt.selected = true;
    limitSel.appendChild(opt);
  });
  if (!Array.prototype.some.call(limitSel.options, function (op) { return op.selected; })) {
    var cur = h('option', { text: fmtN(store.limit) }); cur.value = String(store.limit); cur.selected = true; limitSel.appendChild(cur);
  }
  limitSel.addEventListener('change', function () {
    store.limit = store.setLimit(Number(limitSel.value));
    refreshSummary();
  });
  limitRow.appendChild(h('span', { text: 'My Cards may hold up to' }));
  limitRow.appendChild(limitSel);
  limitRow.appendChild(h('span', { text: store.mode === 'idb' ? 'cards (a cap you can lower; a whole deck of about 30,000 fits).' : 'cards. This browser only allows about 5 MB in total, so a smaller cap is safer.' }));
  var spaceEl = h('div', { attrs: { 'data-role': 'space' }, style: { fontSize: '11px', color: C.muted, lineHeight: '1.5', marginTop: '4px' } });
  var space = null; // what the browser says about free space: {usage, quota} or null
  if (store.estimate) store.estimate().then(function (e) { space = e; if (!destroyed) refreshSummary(); }, function () { /* the browser will not say */ });

  var progress = h('progress', { attrs: { max: '100', value: '0', 'aria-label': 'Import progress' }, style: { width: '100%', marginTop: '8px', display: 'none' } });
  var importBtn = h('button', { type: 'button', className: 'btn btn-primary btn-block', text: 'Import', style: { marginTop: '8px' }, attrs: { 'data-role': 'filter-import' } });
  var closeBtn = h('button', { type: 'button', className: 'btn btn-outline btn-block', text: 'Cancel', style: { marginTop: '6px' } });
  var resultEl = h('div', { attrs: { role: 'status' }, style: { marginTop: '8px', fontSize: '12px', lineHeight: '1.5' } });
  var warningDetailEl = h('div', { className: 'anki-result-warnings', style: { marginTop: '4px' } });
  var progressLabel = h('div', { attrs: { 'aria-live': 'polite' }, style: { fontSize: '11px', color: C.muted, marginTop: '4px', display: 'none' } });
  var stopBtn = h('button', { type: 'button', className: 'btn btn-outline btn-block', text: 'Stop import', style: { marginTop: '6px', display: 'none' }, attrs: { 'data-role': 'filter-stop' } });
  box.appendChild(summary); box.appendChild(detail); box.appendChild(spaceEl); box.appendChild(limitRow); box.appendChild(progress); box.appendChild(progressLabel); box.appendChild(importBtn); box.appendChild(stopBtn); box.appendChild(closeBtn); box.appendChild(resultEl); box.appendChild(warningDetailEl);
  host.appendChild(box);

  function chosenRecords() { return chosenIds(sel, mask).map(function (i) { return records[i]; }); }

  function refreshSummary() {
    var picked = chosenRecords();
    var fresh = 0;
    var bytes = 0;
    for (var i = 0; i < picked.length; i++) {
      if (!store.keys[picked[i].key]) { fresh++; bytes += estimateBytes(picked[i]); }
    }
    var updates = picked.length - fresh;
    var free = Math.max(0, store.limit - store.count);
    summary.textContent = fmtN(picked.length) + ' card' + (picked.length === 1 ? '' : 's') + ' will be imported';
    var lines = [];
    if (updates) lines.push(fmtN(updates) + ' ' + (updates === 1 ? 'is' : 'are') + ' already in My Cards and will be refreshed, not duplicated.');
    lines.push('About ' + fmtMB(bytes) + ' of storage for the new ones.');
    var problem = '';
    if (fresh > free) problem = 'My Cards has room for ' + fmtN(free) + ' more at the current limit, so ' + fmtN(fresh - free) + ' would be left out. Narrow the filter or raise the limit below.';
    else if (store.mode !== 'idb' && store.bytes + bytes > WARN_BYTES) problem = 'This is close to the size your browser can store (about 5 MB). If saving fails nothing is changed; import a smaller part first.';
    else if (space && bytes > 0 && bytes * 1.5 > Math.max(0, space.quota - space.usage)) problem = 'Your browser says it has about ' + fmtMB(Math.max(0, space.quota - space.usage)) + ' free for this site, which may not be enough. If saving fails nothing is changed; import a smaller part first.';
    spaceEl.textContent = space ? 'Browser storage: ' + fmtMB(space.usage) + ' used of about ' + fmtMB(space.quota) + ' allowed (the browser\u2019s estimate).' : '';
    detail.textContent = lines.join(' ');
    if (problem) { var p = h('div', { text: problem, style: { color: C.gold, marginTop: '2px' } }); detail.appendChild(p); }
    importBtn.textContent = picked.length ? 'Import ' + fmtN(Math.min(picked.length, fresh > free ? free + updates : picked.length)) + ' card' + (picked.length === 1 ? '' : 's') : 'Nothing selected';
    importBtn.disabled = busy || picked.length === 0;
    return picked;
  }

  function updateRows() {
    rowRefs.forEach(function (r) {
      var st = stateOf(r.ids, sel, mask);
      r.cb.checked = st.state === 'all';
      r.cb.indeterminate = st.state === 'some';
      r.cnt.textContent = fmtN(st.total);
      r.row.style.opacity = st.total === 0 ? '0.45' : '1';
    });
  }

  function refreshAll() {
    Object.keys(chipEls).forEach(function (id) { chipEls[id].setAttribute('aria-pressed', activeChips.indexOf(id) >= 0 ? 'true' : 'false'); chipEls[id].style.borderColor = activeChips.indexOf(id) >= 0 ? C.green : ''; });
    updateRows();
    refreshSummary();
  }

  var cancelRequested = false;
  stopBtn.addEventListener('click', function () { cancelRequested = true; stopBtn.disabled = true; progressLabel.textContent = 'Stopping\u2026'; });
  importBtn.addEventListener('click', async function () {
    if (busy) return;
    var picked = chosenRecords();
    if (!picked.length) return;
    busy = true;
    cancelRequested = false;
    importBtn.disabled = true;
    stopBtn.disabled = false;
    stopBtn.style.display = '';
    progress.style.display = '';
    progressLabel.style.display = '';
    progress.value = 0;
    progressLabel.textContent = 'Checking cards\u2026';
    resultEl.textContent = '';
    while (warningDetailEl.firstChild) warningDetailEl.removeChild(warningDetailEl.firstChild);
    try {
      var res = await o.onImport(picked, {
        isCancelled: function () { return cancelRequested || destroyed; },
        onProgress: function (done, total, phase) {
          if (destroyed) return;
          // checking the cards is the first 60% of the bar, writing them the rest
          var frac = total ? done / total : 1;
          progress.value = Math.round(phase === 'save' ? 60 + frac * 40 : frac * 60);
          if (!cancelRequested) progressLabel.textContent = (phase === 'save' ? 'Saving ' : 'Checking ') + fmtN(done) + ' of ' + fmtN(total) + '\u2026';
        }
      });
      if (destroyed) return;
      progress.value = (res.cancelled || res.saved === false) ? 0 : 100;
      var parts = [];
      if (res.imported) parts.push(fmtN(res.imported) + ' new');
      if (res.updated) parts.push(fmtN(res.updated) + ' refreshed');
      if (res.unchanged) parts.push(fmtN(res.unchanged) + ' already up to date');
      if (res.rejected) parts.push(fmtN(res.rejected) + ' skipped');
      var ok = (res.imported || res.updated || (res.unchanged && !res.rejected)) && res.saved !== false;
      if (ok && res.imported) askPersistent(); // ask the browser to keep a big import rather than evict it (a hint; it may say no)
      resultEl.style.color = ok ? C.green : (res.cancelled ? C.gold : C.red);
      resultEl.textContent = res.cancelled ? 'Cancelled. Nothing was imported, and your earlier cards are unchanged.' : (parts.length && res.saved !== false ? parts.join(', ') + '. ' : '') + ((!res.cancelled && res.saved === false) ? (res.warnings && res.warnings[0] ? res.warnings[0] : '') : ((res.imported || res.updated) ? 'Find them in Flashcard mode; tags show on each card.' : ''));
      // Warning detail: first 3 shown + scrollable log, merging parse warnings and import warnings
      var allWarnings = (o.warnings || []).concat(res.warnings || []);
      if (allWarnings.length && !res.cancelled) {
        renderWarnings(warningDetailEl, res.warnings || [], o.warnings || []);
      }
      // Copy error log button when the save failed
      if (!res.cancelled && res.saved === false) {
        renderPanelCopyErrorLogButton(warningDetailEl, {
          fileName: o.title || '',
          stage: 'saving cards',
          friendlyMessage: (res.warnings && res.warnings[0]) || 'The import could not be saved.',
          warnings: allWarnings
        }, resultEl);
      }
    } catch (e) {
      resultEl.style.color = C.red;
      resultEl.textContent = 'Nothing was imported, and your earlier cards are unchanged. ' + (e && e.message ? e.message : String(e));
    } finally {
      busy = false;
      importBtn.disabled = false;
      if (resultEl.scrollIntoView) resultEl.scrollIntoView({ block: 'nearest' });
      stopBtn.style.display = 'none';
      progressLabel.style.display = 'none';
      refreshSummary();
    }
  });
  closeBtn.addEventListener('click', function () { if (o.onClose) o.onClose(); });

  // the selected deck's top level starts open so the tree is not a single closed line
  if (tree.root.kids.length === 1) expanded[tree.root.kids[0].path] = true;
  renderTree();
  refreshAll();

  return {
    destroy: function () { destroyed = true; while (host.firstChild) host.removeChild(host.firstChild); },
    getState: function () { return { selected: chosenIds(sel, mask).length, total: records.length, chips: activeChips.slice(), filters: Object.assign({}, filters) }; }
  };
}
