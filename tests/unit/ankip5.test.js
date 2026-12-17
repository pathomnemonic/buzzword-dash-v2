/**
 * tests/unit/ankip5.test.js — Priority 5 tests: card sample, detected fields,
 * warning detail, Copy error log, and malformed .apkg with Copy error log button.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { Blob as NodeBlob } from 'node:buffer';
import { ankiImport } from '../../js/ankiimport.js';
import { readApkg, friendlyApkgMessage } from '../../js/apkgparse.js';
import { ApkgError } from '../../js/apkgzip.js';
import { renderFilterPanel } from '../../js/ankifilterui.js';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');
const initSqlJs = require('sql.js');
const loadSql = () => initSqlJs({ locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm') });

/** Make an .apkg with note type definitions in the col table. */
async function makeApkgWithNoteTypes(notes, models) {
  const SQL = await loadSql();
  const db = new SQL.Database();
  db.run('CREATE TABLE notes (id integer primary key, guid text, tags text, flds text)');
  db.run('CREATE TABLE cards (id integer primary key, nid integer, ord integer, queue integer)');
  db.run('CREATE TABLE col (id integer, models text)');
  db.run('INSERT INTO col VALUES (1, ?)', [JSON.stringify(models)]);
  notes.forEach(function (n, i) {
    db.run('INSERT INTO notes VALUES (?, ?, ?, ?)', [i + 1, n.guid || 'g' + i, '', n.flds]);
    db.run('INSERT INTO cards VALUES (?, ?, ?, ?)', [i + 1, i + 1, 0, 0]);
  });
  const data = db.export();
  db.close();
  const zip = new JSZip();
  zip.file('collection.anki21', data);
  zip.file('media', '{}');
  const buf = await zip.generateAsync({ type: 'uint8array' });
  return new NodeBlob([buf]);
}

/** Make a minimal .apkg without note type definitions. */
async function makeMinimalApkg(noteFields) {
  const SQL = await loadSql();
  const db = new SQL.Database();
  db.run('CREATE TABLE notes (id integer, flds text)');
  noteFields.forEach(function (flds, i) {
    db.run('INSERT INTO notes VALUES (?, ?)', [i + 1, flds]);
  });
  const data = db.export();
  db.close();
  const zip = new JSZip();
  zip.file('collection.anki2', data);
  zip.file('media', '{}');
  const buf = await zip.generateAsync({ type: 'uint8array' });
  return new NodeBlob([buf]);
}

function makeRecords(n) {
  return Array.from({ length: n }, function (_, i) {
    return { front: 'Question ' + i, back: 'Answer ' + i, teach: '', tags: ['tag::' + (i % 3)], key: 'k' + i, suspended: false, buried: false, hasExtra: i % 4 === 0 };
  });
}

describe('Priority 5: card sample in the panel', () => {
  it('shows up to 5 cards in the .anki-sample section', () => {
    const host = document.createElement('div');
    const records = makeRecords(10);
    const panel = renderFilterPanel(host, {
      records: records, warnings: [], title: 'test.apkg',
      store: { count: 0, bytes: 0, keys: {}, limit: 5000, hardLimit: 50000, mode: 'ls', setLimit: (n) => n },
      onImport: async () => ({ imported: 0, updated: 0, unchanged: 0, rejected: 0, warnings: [], saved: true }),
      onClose: () => {}
    });
    const sample = host.querySelector('.anki-sample');
    expect(sample).not.toBeNull();
    expect(sample.textContent).toContain('Sample cards:');
    // Count bullet items (each starts with •)
    const bullets = sample.textContent.match(/\u2022/g) || [];
    expect(bullets.length).toBe(5);
    expect(sample.textContent).toContain('Question 0');
    expect(sample.textContent).toContain('Answer 0');
    panel.destroy();
  });

  it('shows fewer than 5 when the deck has fewer cards', () => {
    const host = document.createElement('div');
    const records = makeRecords(2);
    const panel = renderFilterPanel(host, {
      records: records, warnings: [], title: 'tiny.apkg',
      store: { count: 0, bytes: 0, keys: {}, limit: 5000, hardLimit: 50000, mode: 'ls', setLimit: (n) => n },
      onImport: async () => ({ imported: 0, updated: 0, unchanged: 0, rejected: 0, warnings: [], saved: true }),
      onClose: () => {}
    });
    const sample = host.querySelector('.anki-sample');
    const bullets = sample.textContent.match(/\u2022/g) || [];
    expect(bullets.length).toBe(2);
    panel.destroy();
  });
});

describe('Priority 5: paste preview raised to 5', () => {
  it('showPreview renders up to 5 cards', () => {
    const box = document.createElement('div');
    ankiImport.mount(box, { customCards: { add() {}, getAll: () => [], importJSON: () => ({ importedCount: 0, rejectedCount: 0, rejected: [] }) }, toast() {}, reportError() {} });
    const cards = Array.from({ length: 8 }, (_, i) => ({ front: 'F' + i, back: 'B' + i }));
    const result = ankiImport.parseDelimitedText(cards.map((c) => c.front + '\t' + c.back).join('\n'));
    // Trigger the preview by pasting
    const preview = box.querySelector('.anki-import-preview');
    // We cannot call showPreview directly but we can verify the parse result shape
    expect(result.cards.length).toBe(8);
    // Verify that the paste area input triggers a preview (simulating the event)
    const textarea = box.querySelector('textarea');
    textarea.value = cards.map((c) => c.front + '\t' + c.back).join('\n');
    textarea.dispatchEvent(new Event('input'));
    return new Promise((resolve) => {
      setTimeout(() => {
        const text = preview.textContent;
        // Should show 5 bullets (• characters)
        const bullets = (text.match(/\u2022/g) || []);
        expect(bullets.length).toBe(5);
        ankiImport.unmount();
        resolve();
      }, 400);
    });
  });
});

describe('Priority 5: detected fields from note types', () => {
  it('reads note type field names from the col table and shows them in the panel', async () => {
    const models = {
      '1234': {
        name: 'Basic',
        flds: [
          { name: 'Front', ord: 0 },
          { name: 'Back', ord: 1 },
          { name: 'Extra', ord: 2 }
        ]
      }
    };
    const blob = await makeApkgWithNoteTypes(
      [{ flds: 'What is 2+2?\x1f4\x1fMath fact' }],
      models
    );
    const batches = [];
    const stats = await readApkg(blob, { emit: (b) => batches.push(b), loadSql });
    expect(stats.noteTypes.length).toBe(1);
    expect(stats.noteTypes[0].name).toBe('Basic');
    expect(stats.noteTypes[0].fields).toEqual(['Front', 'Back', 'Extra']);

    // Now render the panel and verify field names appear
    const host = document.createElement('div');
    const records = batches.flat();
    const panel = renderFilterPanel(host, {
      records: records, warnings: [], title: 'test.apkg',
      noteTypes: stats.noteTypes,
      store: { count: 0, bytes: 0, keys: {}, limit: 5000, hardLimit: 50000, mode: 'ls', setLimit: (n) => n },
      onImport: async () => ({ imported: 0, updated: 0, unchanged: 0, rejected: 0, warnings: [], saved: true }),
      onClose: () => {}
    });
    const fieldsEl = host.querySelector('.anki-fields');
    expect(fieldsEl).not.toBeNull();
    expect(fieldsEl.textContent).toContain('Front');
    expect(fieldsEl.textContent).toContain('(front)');
    expect(fieldsEl.textContent).toContain('Back');
    expect(fieldsEl.textContent).toContain('(back)');
    expect(fieldsEl.textContent).toContain('Extra');
    expect(fieldsEl.textContent).toContain('(extra)');
    panel.destroy();
  });

  it('shows multiple note types grouped when a deck has more than one', async () => {
    const models = {
      '100': {
        name: 'Basic',
        flds: [{ name: 'Question', ord: 0 }, { name: 'Answer', ord: 1 }]
      },
      '200': {
        name: 'Cloze',
        flds: [{ name: 'Text', ord: 0 }, { name: 'Extra', ord: 1 }]
      }
    };
    const blob = await makeApkgWithNoteTypes(
      [{ flds: 'Q\x1fA' }],
      models
    );
    const batches = [];
    const stats = await readApkg(blob, { emit: (b) => batches.push(b), loadSql });
    expect(stats.noteTypes.length).toBe(2);
    expect(stats.noteTypes[0].name).toBe('Basic');
    expect(stats.noteTypes[1].name).toBe('Cloze');

    const host = document.createElement('div');
    const panel = renderFilterPanel(host, {
      records: batches.flat(), warnings: [], title: 'multi.apkg',
      noteTypes: stats.noteTypes,
      store: { count: 0, bytes: 0, keys: {}, limit: 5000, hardLimit: 50000, mode: 'ls', setLimit: (n) => n },
      onImport: async () => ({ imported: 0, updated: 0, unchanged: 0, rejected: 0, warnings: [], saved: true }),
      onClose: () => {}
    });
    const fieldsEl = host.querySelector('.anki-fields');
    expect(fieldsEl.textContent).toContain('Basic');
    expect(fieldsEl.textContent).toContain('Cloze');
    expect(fieldsEl.textContent).toContain('Question');
    expect(fieldsEl.textContent).toContain('Text');
    panel.destroy();
  });

  it('falls back to positional labels for a minimal database without note type definitions', async () => {
    const blob = await makeMinimalApkg(['Hello\x1fWorld']);
    const batches = [];
    const stats = await readApkg(blob, { emit: (b) => batches.push(b), loadSql });
    expect(stats.noteTypes).toEqual([]);

    const host = document.createElement('div');
    const panel = renderFilterPanel(host, {
      records: batches.flat(), warnings: [], title: 'minimal.apkg',
      noteTypes: [],
      store: { count: 0, bytes: 0, keys: {}, limit: 5000, hardLimit: 50000, mode: 'ls', setLimit: (n) => n },
      onImport: async () => ({ imported: 0, updated: 0, unchanged: 0, rejected: 0, warnings: [], saved: true }),
      onClose: () => {}
    });
    const fieldsEl = host.querySelector('.anki-fields');
    expect(fieldsEl).not.toBeNull();
    expect(fieldsEl.textContent).toContain('Field 1 is the front');
    expect(fieldsEl.textContent).toContain('field 2 the back');
    panel.destroy();
  });

  it('shows detected shape for delimited text files', () => {
    const result = ankiImport.parseDelimitedText('#separator:tab\n#html:true\n#guid column:1\n#tags column:3\nG1\tQ\tA\ttag1\n');
    expect(result.detectedShape).not.toBeNull();
    expect(result.detectedShape.delimiter).toBe('tab');
    expect(result.detectedShape.hasDirectives).toBe(true);
    expect(result.detectedShape.droppedColumns).toContain('guid');
    expect(result.detectedShape.droppedColumns).toContain('tags');

    // Render panel with detectedShape
    const host = document.createElement('div');
    const panel = renderFilterPanel(host, {
      records: result.cards, warnings: [], title: 'export.txt',
      detectedShape: result.detectedShape,
      store: { count: 0, bytes: 0, keys: {}, limit: 5000, hardLimit: 50000, mode: 'ls', setLimit: (n) => n },
      onImport: async () => ({ imported: 0, updated: 0, unchanged: 0, rejected: 0, warnings: [], saved: true }),
      onClose: () => {}
    });
    const fieldsEl = host.querySelector('.anki-fields');
    expect(fieldsEl).not.toBeNull();
    expect(fieldsEl.textContent).toContain('tab');
    expect(fieldsEl.textContent).toContain('guid');
    panel.destroy();
  });
});

describe('Priority 5: completion summary with error detail', () => {
  it('shows first 3 warnings and a scrollable log after import', async () => {
    const host = document.createElement('div');
    const warnings = ['Warning 1', 'Warning 2', 'Warning 3', 'Warning 4', 'Warning 5'];
    const records = makeRecords(3);
    const panel = renderFilterPanel(host, {
      records: records, warnings: ['Parse warning A'],
      title: 'test.apkg',
      store: { count: 0, bytes: 0, keys: {}, limit: 5000, hardLimit: 50000, mode: 'ls', setLimit: (n) => n },
      onImport: async () => ({
        imported: 2, updated: 0, unchanged: 0, rejected: 1, warnings: warnings, saved: true
      }),
      onClose: () => {}
    });
    // Click import
    const importBtn = host.querySelector('[data-role="filter-import"]');
    importBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    const resultText = host.querySelector('[role="status"]').textContent;
    expect(resultText).toContain('2 new');
    expect(resultText).toContain('1 skipped');
    // Check that warning detail is rendered
    const warningHost = host.querySelector('.anki-result-warnings');
    expect(warningHost).not.toBeNull();
    expect(warningHost.textContent).toContain('Parse warning A');
    expect(warningHost.textContent).toContain('Warning 1');
    // Check scrollable log exists
    const log = warningHost.querySelector('.anki-warning-log');
    expect(log).not.toBeNull();
    expect(log.textContent).toContain('Warning 5');
    panel.destroy();
  });
});

describe('Priority 5: Copy error log', () => {
  it('assembles a plain text error log with all the right fields', () => {
    const log = ankiImport.assembleErrorLog({
      fileName: 'deck.apkg',
      stage: 'reading the file',
      friendlyMessage: 'That file is not an Anki deck package.',
      errorCode: 'not-zip',
      errorMessage: 'Not a ZIP',
      warnings: ['Warning 1', 'Warning 2']
    });
    expect(log).toContain('PathoMnemonic Dx Dash');
    expect(log).toContain('File: deck.apkg');
    expect(log).toContain('Stage: reading the file');
    expect(log).toContain('Error code: not-zip');
    expect(log).toContain('Warning 1');
    expect(log).toContain('Warning 2');
  });

  it('shows the Copy error log button when a malformed .apkg fails to read', async () => {
    localStorage.clear();
    const { customCards } = await import('../../js/customcards.js');
    const { storage } = await import('../../js/storage.js');
    storage.load();
    const box = document.createElement('div');
    document.body.appendChild(box);
    ankiImport.mount(box, { customCards, storage, toast() {}, reportError() {} });

    // Create a bad file
    const badBuf = new Uint8Array([1, 2, 3, 4, 5]);
    const badFile = { name: 'broken.apkg', size: badBuf.length, arrayBuffer: async () => badBuf.buffer };

    // Simulate file input
    const input = box.querySelector('.anki-dropzone input[type="file"]');
    Object.defineProperty(input, 'files', { value: [badFile] });
    input.dispatchEvent(new Event('change'));

    // Wait for the read to complete
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50));
      if (box.querySelector('[data-role="copy-error-log"]')) break;
    }

    // The status should show a friendly message
    const status = box.querySelector('.anki-import-status');
    expect(status.textContent).toMatch(/not an Anki deck package|Could not read/);
    // The Copy error log button should be present
    const copyBtn = box.querySelector('[data-role="copy-error-log"]');
    expect(copyBtn).not.toBeNull();
    expect(copyBtn.textContent).toBe('Copy error log');

    ankiImport.unmount();
    if (box.parentNode) box.parentNode.removeChild(box);
  });
});

describe('Priority 5: detectedShape for plain paste', () => {
  it('auto detects tab delimiter without directives', () => {
    const r = ankiImport.parseDelimitedText('Q one\tA one\nQ two\tA two\n');
    expect(r.detectedShape).not.toBeNull();
    expect(r.detectedShape.delimiter).toBe('tab');
    expect(r.detectedShape.hasDirectives).toBe(false);
    expect(r.detectedShape.droppedColumns).toEqual([]);
  });

  it('auto detects comma delimiter', () => {
    const r = ankiImport.parseDelimitedText('Q one,A one\nQ two,A two\n');
    expect(r.detectedShape).not.toBeNull();
    expect(r.detectedShape.delimiter).toBe('comma');
  });
});

describe('Priority 5: noteTypes carried through readApkg', () => {
  it('readApkg returns noteTypes array even for a deck without definitions', async () => {
    const blob = await makeMinimalApkg(['Q\x1fA']);
    const batches = [];
    const stats = await readApkg(blob, { emit: (b) => batches.push(b), loadSql });
    expect(Array.isArray(stats.noteTypes)).toBe(true);
    expect(stats.noteTypes.length).toBe(0);
  });
});
