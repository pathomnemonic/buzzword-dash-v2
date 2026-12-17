// @vitest-environment node
//
// Ranked config sanitize and defaults (js/rankedconfig.js).

import { describe, it, expect } from 'vitest';
import { defaultRankedConfig, sanitizeRankedConfig } from '../../js/rankedconfig.js';

describe('rankedconfig', function () {
  it('defaults to disabled', function () {
    expect(defaultRankedConfig()).toEqual({ enabled: false });
  });

  it('sanitize accepts enabled true', function () {
    expect(sanitizeRankedConfig({ enabled: true })).toEqual({ enabled: true });
  });

  it('sanitize accepts enabled false', function () {
    expect(sanitizeRankedConfig({ enabled: false })).toEqual({ enabled: false });
  });

  it('sanitize returns defaults for bad input', function () {
    expect(sanitizeRankedConfig(null)).toEqual({ enabled: false });
    expect(sanitizeRankedConfig(undefined)).toEqual({ enabled: false });
    expect(sanitizeRankedConfig(42)).toEqual({ enabled: false });
    expect(sanitizeRankedConfig('true')).toEqual({ enabled: false });
    expect(sanitizeRankedConfig([])).toEqual({ enabled: false });
    expect(sanitizeRankedConfig({})).toEqual({ enabled: false });
  });

  it('sanitize ignores unknown keys', function () {
    expect(sanitizeRankedConfig({ enabled: true, bogus: 'yes', extra: 123 })).toEqual({ enabled: true });
  });
});
