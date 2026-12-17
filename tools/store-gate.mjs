#!/usr/bin/env node
/**
 * store-gate.mjs — pre-submission store gate: confirms the compiled build
 * contains every feature the listing, products and paywall promise.
 *
 *   npm run build && node tools/store-gate.mjs
 *
 * Each line item reads the compiled dist, not source, to catch build-config
 * divergence. The expected values are parsed from the client source at the
 * repo root. PASS/FAIL/NOT VERIFIED per item; exit 1 on any FAIL.
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { pathToFileURL } from 'node:url';

/* ------------------------------------------------------------------ */
/*  helpers                                                           */
/* ------------------------------------------------------------------ */

function walk(dir, out) {
  out = out || [];
  readdirSync(dir).forEach(function (n) {
    var p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  });
  return out;
}

function safeRead(path) {
  try { return existsSync(path) ? readFileSync(path, 'utf8') : null; } catch (e) { return null; }
}

function safeJson(path) {
  var text = safeRead(path);
  if (text === null) return null;
  try { return JSON.parse(text); } catch (e) { return null; }
}

/* ------------------------------------------------------------------ */
/*  parse expected values from source                                 */
/* ------------------------------------------------------------------ */

var PLAN_RE = /^[a-z0-9_.]{3,64}$/;

function parseDefaultPlans(root) {
  var src = safeRead(join(root, 'js/proconfig.js'));
  if (!src) return null;
  var m = src.match(/DEFAULT_PLANS\s*=\s*\[([^\]]*)\]/);
  if (!m) return null;
  var ids = [];
  m[1].replace(/'([^']+)'/g, function (_, id) { ids.push(id); });
  return ids.length ? ids : null;
}

function parseDefaultLibrary(root) {
  var src = safeRead(join(root, 'js/proconfig.js'));
  if (!src) return null;
  var m = src.match(/DEFAULT_LIBRARY_PRODUCT\s*=\s*'([^']+)'/);
  return m ? m[1] : null;
}

function parseTipProducts(root) {
  var src = safeRead(join(root, 'js/tipjar.js'));
  if (!src) return null;
  var ids = [];
  src.replace(/id:\s*'([^']+)'/g, function (_, id) { ids.push(id); });
  return ids.length ? ids : null;
}

function parseTipPaymentUrl(root) {
  var src = safeRead(join(root, 'js/tipconfig.js'));
  if (!src) return null;
  var m = src.match(/TIP_PAYMENT_URL\s*=\s*'([^']+)'/);
  return m ? m[1] : null;
}

function effectiveProducts(root, dist) {
  var defaults = parseDefaultPlans(root) || [];
  var defaultLib = parseDefaultLibrary(root) || '';
  var plans = defaults.slice();
  var library = defaultLib;

  var rc = safeJson(join(dist, 'remote-config.json'));
  if (rc && rc.pro && typeof rc.pro === 'object') {
    if (Array.isArray(rc.pro.plans)) {
      var valid = rc.pro.plans.filter(function (p) { return typeof p === 'string' && PLAN_RE.test(p); }).slice(0, 4);
      if (valid.length) plans = valid;
    }
    if (typeof rc.pro.library === 'string' && PLAN_RE.test(rc.pro.library)) {
      library = rc.pro.library;
    }
  }
  return { plans: plans, library: library };
}

/* ------------------------------------------------------------------ */
/*  the gate                                                          */
/* ------------------------------------------------------------------ */

/**
 * @param {string} root  repo root (where package.json lives)
 * @param {string} dist  the compiled build folder
 * @returns {{items: {name: string, status: string, detail: string}[]}}
 */
export function storeGate(root, dist) {
  var items = [];

  function pass(name, detail) { items.push({ name: name, status: 'PASS', detail: detail || '' }); }
  function fail(name, detail) { items.push({ name: name, status: 'FAIL', detail: detail || '' }); }
  function notVerified(name, detail) { items.push({ name: name, status: 'NOT VERIFIED', detail: detail || '' }); }

  /* ---- guard: dist must exist ---- */
  if (!existsSync(dist)) {
    fail('build', 'no build in ' + dist + ': run npm run build first');
    return { items: items };
  }

  /* ---- collect shipped JS ---- */
  var files = walk(dist);
  var jsFiles = files.filter(function (f) { return extname(f) === '.js' && f.indexOf('/assets/') >= 0; });
  var allJs = '';
  jsFiles.forEach(function (f) { allJs += safeRead(f) || ''; });

  /* ================================================================ */
  /*  LINE ITEM 1: paywall products                                   */
  /* ================================================================ */
  (function () {
    var eff = effectiveProducts(root, dist);
    var tips = parseTipProducts(root);
    if (!eff.plans.length && !eff.library) {
      fail('products', 'could not parse expected product ids from source');
      return;
    }
    if (!tips) {
      fail('products', 'could not parse tip product ids from js/tipjar.js');
      return;
    }
    if (!jsFiles.length) {
      fail('products', 'no JS bundles found in ' + dist + '/assets');
      return;
    }

    var expected = eff.plans.concat([eff.library]).concat(tips);
    var missing = [];
    expected.forEach(function (id) {
      if (id && allJs.indexOf(id) < 0) missing.push(id);
    });

    // Locker prefix
    var lockerOk = allJs.indexOf('dxdash_item_') >= 0;

    if (missing.length || !lockerOk) {
      var parts = [];
      if (missing.length) parts.push('missing product ids in shipped JS: ' + missing.join(', '));
      if (!lockerOk) parts.push('Locker prefix dxdash_item_ not found in shipped JS');
      fail('products', parts.join('; '));
    } else {
      pass('products', expected.length + ' product ids and Locker prefix confirmed in shipped JS');
    }
  })();

  /* ================================================================ */
  /*  LINE ITEM 2: referral entry point                               */
  /* ================================================================ */
  (function () {
    var marker = 'Invite a friend: you both get a month of Pro';
    if (!jsFiles.length) {
      fail('referral', 'no JS bundles found in ' + dist + '/assets');
      return;
    }
    if (allJs.indexOf(marker) >= 0) {
      pass('referral', 'invite summary string found in shipped JS');
    } else {
      fail('referral', 'invite summary string not found in shipped JS');
    }
  })();

  /* ================================================================ */
  /*  LINE ITEM 3: tip link and Ko-fi                                 */
  /* ================================================================ */
  (function () {
    var configuredUrl = parseTipPaymentUrl(root);
    if (!configuredUrl) {
      fail('tip link', 'could not parse TIP_PAYMENT_URL from js/tipconfig.js');
      return;
    }
    if (!jsFiles.length) {
      fail('tip link', 'no JS bundles found in ' + dist + '/assets');
      return;
    }

    var problems = [];

    // the configured Stripe link must be in the shipped JS
    var isStripe = /^https:\/\/buy\.stripe\.com\//.test(configuredUrl);
    if (!isStripe) {
      problems.push('TIP_PAYMENT_URL is not a buy.stripe.com link: ' + configuredUrl);
    }
    if (allJs.indexOf(configuredUrl) < 0) {
      problems.push('configured tip URL not found in shipped JS');
    }

    // Ko-fi: fail on actual Ko-fi links (https://ko-fi.com/...) in shipped JS;
    // the bare hostname in the refusal regex (ko-fi.com without https://) is allowed
    var kofiLinkRe = /https:\/\/ko-fi\.com\//gi;
    var kofiMatch = allJs.match(kofiLinkRe);
    if (kofiMatch && kofiMatch.length > 0) {
      problems.push('Ko-fi URL found as a link in shipped JS (' + kofiMatch.length + ' occurrence' + (kofiMatch.length > 1 ? 's' : '') + ')');
    }

    if (problems.length) {
      fail('tip link', problems.join('; '));
    } else {
      pass('tip link', 'Stripe payment link confirmed, no Ko-fi link in shipped JS');
    }
  })();

  /* ================================================================ */
  /*  LINE ITEM 4: terms operator                                     */
  /* ================================================================ */
  (function () {
    var termsPath = join(dist, 'terms.html');
    var terms = safeRead(termsPath);
    if (terms === null) {
      fail('terms operator', 'dist/terms.html is missing');
      return;
    }

    var problems = [];

    // positive check: the operator sentence names PathoMnemonic
    if (terms.indexOf('made and run by PathoMnemonic') < 0) {
      problems.push('operator sentence naming PathoMnemonic not found in dist/terms.html');
    }

    // personal name check: from env, never hardcoded
    var personalName = (typeof process !== 'undefined' && process.env && process.env.STORE_GATE_PERSONAL_NAME) ? process.env.STORE_GATE_PERSONAL_NAME.trim() : '';
    if (personalName) {
      // case insensitive search for the personal name (may be multiple words: first last)
      var nameParts = personalName.split(/\s+/).filter(function (s) { return s.length > 0; });
      var found = [];
      nameParts.forEach(function (part) {
        if (terms.toLowerCase().indexOf(part.toLowerCase()) >= 0) found.push(part);
      });
      if (found.length) {
        problems.push('personal name text found in dist/terms.html');
      }
    }

    if (problems.length) {
      fail('terms operator', problems.join('; '));
    } else if (!personalName) {
      // the operator line passed, but we could not check the personal name
      items.push({ name: 'terms operator', status: 'WARN', detail: 'operator is PathoMnemonic; personal name not checked (set STORE_GATE_PERSONAL_NAME to enable)' });
    } else {
      pass('terms operator', 'operator is PathoMnemonic, personal name not found');
    }
  })();

  /* ================================================================ */
  /*  LINE ITEM 5: EU exclusion                                       */
  /* ================================================================ */
  notVerified('EU exclusion', 'territory availability is set in the store consoles, not in the build');

  return { items: items };
}

/* ------------------------------------------------------------------ */
/*  CLI wrapper                                                       */
/* ------------------------------------------------------------------ */

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  var result = storeGate(process.cwd(), join(process.cwd(), 'dist'));
  var passCount = 0;
  var failCount = 0;
  var nvCount = 0;
  var warnCount = 0;
  result.items.forEach(function (item) {
    var tag = item.status;
    if (tag === 'PASS') passCount++;
    else if (tag === 'FAIL') failCount++;
    else if (tag === 'NOT VERIFIED') nvCount++;
    else if (tag === 'WARN') warnCount++;
    console.log(tag + ' [' + item.name + '] ' + item.detail);
  });
  var parts = [passCount + ' PASS', failCount + ' FAIL'];
  if (nvCount) parts.push(nvCount + ' NOT VERIFIED');
  if (warnCount) parts.push(warnCount + ' WARN');
  console.log('Store gate: ' + parts.join(', '));
  process.exit(failCount ? 1 : 0);
}
