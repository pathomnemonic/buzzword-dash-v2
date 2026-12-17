/**
 * rankedconfig.js — ranked mode remote config: whether ranked matches are enabled, controllable from
 * public/remote-config.json without a new binary (the same pattern as proconfig.js for Pro).
 *
 * Ranked ships OFF by default. To turn it on without a release:
 *   { "ranked": { "enabled": true } }
 *
 * The build flag VITE_FEATURE_RANKED_MATCHES=1 also turns it on at build time (see features.js); the
 * remote config can turn it on OR off regardless of the build flag, just as Pro's remote config can.
 */

/** @typedef {{enabled: boolean}} RankedConfig */

/** @returns {RankedConfig} */
export function defaultRankedConfig() {
  return { enabled: false };
}

/** @returns {RankedConfig} */
export function sanitizeRankedConfig(raw) {
  var out = defaultRankedConfig();
  if (!raw || typeof raw !== 'object') return out;
  if (raw.enabled === true) out.enabled = true;
  if (raw.enabled === false) out.enabled = false;
  return out;
}
