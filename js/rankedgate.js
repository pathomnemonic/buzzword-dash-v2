/**
 * rankedgate.js — the combined ranked gate: is ranked mode available to this player right now?
 *
 * Ranked is live when:
 *   1. The remote config says enabled (rankedConfig().enabled), OR the build flag is on (FEATURES.rankedMatches), AND
 *   2. The backend is available (FEATURES.backend AND ranked.isAvailable()).
 *
 * This mirrors Pro's proLive() pattern: the remote file can turn the feature on without a build flag.
 * The result is re-evaluated when the remote config loads (listen for dx:ranked-config-changed).
 */

import { FEATURES } from './features.js';
import { rankedConfig } from './remoteconfig.js';
import { ranked } from './ranked.js';

/** Is ranked mode available to this player right now? */
export function rankedLive() {
  if (!FEATURES.backend) return false;
  var enabled = rankedConfig().enabled || FEATURES.rankedMatches;
  return enabled && ranked.isAvailable();
}
