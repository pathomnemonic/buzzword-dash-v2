import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { storeGate } from '../../tools/store-gate.mjs';

/* ------------------------------------------------------------------ */
/*  fixture builder                                                   */
/* ------------------------------------------------------------------ */

var PLAN_IDS = ['dxdash_pro_yearly', 'dxdash_pro_monthly', 'dxdash_pro_pass3m', 'dxdash_pro_lifetime'];
var LIBRARY_ID = 'dxdash_library';
var TIP_IDS = ['dxdash_tip_small', 'dxdash_tip_medium', 'dxdash_tip_large'];
var TIP_URL = 'https://buy.stripe.com/cNifZi9Ek2ffbDJ8DS3wQ00';
var REFERRAL_MARKER = 'Invite a friend: you both get a month of Pro';
var OPERATOR_SENTENCE = 'Dx Dash (the "Service") is an exam study game made and run by PathoMnemonic, an independent developer';
var KOFI_REFUSAL = "/(^|\\.)ko-fi\\.com$/i";

function allProductLiterals() {
  return PLAN_IDS.concat([LIBRARY_ID]).concat(TIP_IDS).concat(['dxdash_item_']);
}

function healthyBundle() {
  var parts = allProductLiterals().map(function (id) { return "'" + id + "'"; });
  parts.push("'" + REFERRAL_MARKER + "'");
  parts.push("'" + TIP_URL + "'");
  parts.push(KOFI_REFUSAL);
  return parts.join(';\n') + ';\nconsole.log(1);';
}

function healthyTerms() {
  return '<html><body><p>' + OPERATOR_SENTENCE + ' ("we", "us").</p><p>PathoMnemonic</p></body></html>';
}

function healthyRemoteConfig() {
  return '{"killed":[],"pro":{"enabled":true}}';
}

function healthyProconfig() {
  return "export var DEFAULT_PLANS = ['dxdash_pro_yearly', 'dxdash_pro_monthly', 'dxdash_pro_pass3m', 'dxdash_pro_lifetime'];\nexport var DEFAULT_LIBRARY_PRODUCT = 'dxdash_library';\n";
}

function healthyTipconfig() {
  return "export var TIP_PAYMENT_URL = '" + TIP_URL + "';\n";
}

function healthyTipjar() {
  return "export var TIP_PRODUCTS = [\n{ id: 'dxdash_tip_small', label: 'a' },\n{ id: 'dxdash_tip_medium', label: 'b' },\n{ id: 'dxdash_tip_large', label: 'c' }\n];\n";
}

function fixture(over) {
  over = over || {};
  var root = mkdtempSync(join(tmpdir(), 'sg-'));
  var dist = join(root, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  mkdirSync(join(root, 'js'), { recursive: true });

  // source files the gate reads for expected values
  writeFileSync(join(root, 'js/proconfig.js'), over.proconfig !== undefined ? over.proconfig : healthyProconfig());
  writeFileSync(join(root, 'js/tipconfig.js'), over.tipconfig !== undefined ? over.tipconfig : healthyTipconfig());
  writeFileSync(join(root, 'js/tipjar.js'), over.tipjar !== undefined ? over.tipjar : healthyTipjar());

  // dist files
  var distFiles = {
    'assets/app-12345678.js': healthyBundle(),
    'remote-config.json': healthyRemoteConfig(),
    'terms.html': healthyTerms()
  };
  if (over.dist) {
    Object.keys(over.dist).forEach(function (k) {
      if (over.dist[k] === null) delete distFiles[k];
      else distFiles[k] = over.dist[k];
    });
  }
  Object.keys(distFiles).forEach(function (f) {
    writeFileSync(join(dist, f), distFiles[f]);
  });

  return { root: root, dist: dist };
}

function statusOf(result, name) {
  for (var i = 0; i < result.items.length; i++) {
    if (result.items[i].name === name) return result.items[i].status;
  }
  return undefined;
}

function detailOf(result, name) {
  for (var i = 0; i < result.items.length; i++) {
    if (result.items[i].name === name) return result.items[i].detail;
  }
  return undefined;
}

function statuses(result) {
  var out = {};
  result.items.forEach(function (item) { out[item.name] = item.status; });
  return out;
}

/* ------------------------------------------------------------------ */
/*  tests                                                             */
/* ------------------------------------------------------------------ */

describe('store gate', function () {

  it('passes all decidable lines on a healthy fixture', function () {
    var f = fixture();
    var r = storeGate(f.root, f.dist);
    var s = statuses(r);
    expect(s['products']).toBe('PASS');
    expect(s['referral']).toBe('PASS');
    expect(s['tip link']).toBe('PASS');
    // terms: without STORE_GATE_PERSONAL_NAME, it is WARN (not FAIL, not silent PASS)
    expect(s['terms operator']).toBe('WARN');
    expect(s['EU exclusion']).toBe('NOT VERIFIED');
    // no FAILs
    expect(r.items.filter(function (i) { return i.status === 'FAIL'; })).toEqual([]);
  });

  it('passes terms operator fully when personal name is set and absent from terms', function () {
    var original = process.env.STORE_GATE_PERSONAL_NAME;
    process.env.STORE_GATE_PERSONAL_NAME = 'Zarathrustra Exampleson';
    try {
      var f = fixture();
      var r = storeGate(f.root, f.dist);
      expect(statusOf(r, 'terms operator')).toBe('PASS');
    } finally {
      if (original === undefined) delete process.env.STORE_GATE_PERSONAL_NAME;
      else process.env.STORE_GATE_PERSONAL_NAME = original;
    }
  });

  it('fails terms when the personal name is found in terms.html', function () {
    var original = process.env.STORE_GATE_PERSONAL_NAME;
    process.env.STORE_GATE_PERSONAL_NAME = 'PathoMnemonic';
    try {
      var f = fixture();
      var r = storeGate(f.root, f.dist);
      expect(statusOf(r, 'terms operator')).toBe('FAIL');
      expect(detailOf(r, 'terms operator')).toMatch(/personal name/);
    } finally {
      if (original === undefined) delete process.env.STORE_GATE_PERSONAL_NAME;
      else process.env.STORE_GATE_PERSONAL_NAME = original;
    }
  });

  it('fails the products line when a product id is removed and names the missing id', function () {
    var bundle = healthyBundle().replace("'dxdash_pro_yearly'", "'something_else'");
    var f = fixture({ dist: { 'assets/app-12345678.js': bundle } });
    var r = storeGate(f.root, f.dist);
    expect(statusOf(r, 'products')).toBe('FAIL');
    expect(detailOf(r, 'products')).toMatch(/dxdash_pro_yearly/);
  });

  it('fails the products line when a tip id is removed', function () {
    var bundle = healthyBundle().replace("'dxdash_tip_medium'", "'nope'");
    var f = fixture({ dist: { 'assets/app-12345678.js': bundle } });
    var r = storeGate(f.root, f.dist);
    expect(statusOf(r, 'products')).toBe('FAIL');
    expect(detailOf(r, 'products')).toMatch(/dxdash_tip_medium/);
  });

  it('fails the products line when the Locker prefix is removed', function () {
    var bundle = healthyBundle().replace("'dxdash_item_'", "'nope'");
    var f = fixture({ dist: { 'assets/app-12345678.js': bundle } });
    var r = storeGate(f.root, f.dist);
    expect(statusOf(r, 'products')).toBe('FAIL');
    expect(detailOf(r, 'products')).toMatch(/dxdash_item_/);
  });

  it('fails the tip line when a Ko-fi link is injected as the tip URL', function () {
    var bundle = healthyBundle() + "\n'https://ko-fi.com/someone';\n";
    var f = fixture({ dist: { 'assets/app-12345678.js': bundle } });
    var r = storeGate(f.root, f.dist);
    expect(statusOf(r, 'tip link')).toBe('FAIL');
    expect(detailOf(r, 'tip link')).toMatch(/Ko-fi/);
  });

  it('passes the tip line when only the refusal pattern (bare hostname) is present', function () {
    // the healthy bundle already includes the refusal pattern and no Ko-fi link
    var f = fixture();
    var r = storeGate(f.root, f.dist);
    expect(statusOf(r, 'tip link')).toBe('PASS');
  });

  it('fails the tip line when the configured Stripe URL is missing from the build', function () {
    var bundle = healthyBundle().replace(TIP_URL, 'https://example.com/pay');
    var f = fixture({ dist: { 'assets/app-12345678.js': bundle } });
    var r = storeGate(f.root, f.dist);
    expect(statusOf(r, 'tip link')).toBe('FAIL');
    expect(detailOf(r, 'tip link')).toMatch(/configured tip URL not found/);
  });

  it('fails the terms line when the operator sentence names someone else', function () {
    var terms = '<html><body><p>Dx Dash (the "Service") is an exam study game made and run by SomeoneElse, an independent developer.</p></body></html>';
    var f = fixture({ dist: { 'terms.html': terms } });
    var r = storeGate(f.root, f.dist);
    expect(statusOf(r, 'terms operator')).toBe('FAIL');
    expect(detailOf(r, 'terms operator')).toMatch(/PathoMnemonic/);
  });

  it('fails the terms line when dist/terms.html is missing', function () {
    var f = fixture({ dist: { 'terms.html': null } });
    var r = storeGate(f.root, f.dist);
    expect(statusOf(r, 'terms operator')).toBe('FAIL');
    expect(detailOf(r, 'terms operator')).toMatch(/missing/);
  });

  it('fails the referral line when the invite summary string is removed', function () {
    var bundle = healthyBundle().replace(REFERRAL_MARKER, 'nothing here');
    var f = fixture({ dist: { 'assets/app-12345678.js': bundle } });
    var r = storeGate(f.root, f.dist);
    expect(statusOf(r, 'referral')).toBe('FAIL');
  });

  it('fails gracefully when dist does not exist', function () {
    var root = mkdtempSync(join(tmpdir(), 'sg-'));
    mkdirSync(join(root, 'js'), { recursive: true });
    writeFileSync(join(root, 'js/proconfig.js'), healthyProconfig());
    writeFileSync(join(root, 'js/tipconfig.js'), healthyTipconfig());
    writeFileSync(join(root, 'js/tipjar.js'), healthyTipjar());
    var r = storeGate(root, join(root, 'dist'));
    expect(r.items.length).toBe(1);
    expect(r.items[0].status).toBe('FAIL');
    expect(r.items[0].detail).toMatch(/no build/);
  });

  it('fails gracefully when remote-config.json is not valid JSON', function () {
    var f = fixture({ dist: { 'remote-config.json': 'NOT JSON{' } });
    var r = storeGate(f.root, f.dist);
    // the gate should still produce results (products falls back to defaults)
    expect(r.items.length).toBeGreaterThan(0);
    // products should still pass because defaults are used when rc is unparseable
    expect(statusOf(r, 'products')).toBe('PASS');
  });

  it('uses remote-config.json overrides when present and valid', function () {
    var rc = '{"pro":{"enabled":true,"plans":["custom_yearly","custom_monthly"],"library":"custom_lib"}}';
    // the bundle must contain the custom ids
    var bundle = "'custom_yearly';'custom_monthly';'custom_lib';"
      + "'dxdash_tip_small';'dxdash_tip_medium';'dxdash_tip_large';"
      + "'dxdash_item_';"
      + "'" + REFERRAL_MARKER + "';"
      + "'" + TIP_URL + "';"
      + KOFI_REFUSAL + ";"
      + "console.log(1);";
    var f = fixture({
      dist: {
        'remote-config.json': rc,
        'assets/app-12345678.js': bundle
      }
    });
    var r = storeGate(f.root, f.dist);
    expect(statusOf(r, 'products')).toBe('PASS');
  });

  it('EU exclusion is always NOT VERIFIED', function () {
    var f = fixture();
    var r = storeGate(f.root, f.dist);
    expect(statusOf(r, 'EU exclusion')).toBe('NOT VERIFIED');
    expect(detailOf(r, 'EU exclusion')).toMatch(/store consoles/);
  });
});
