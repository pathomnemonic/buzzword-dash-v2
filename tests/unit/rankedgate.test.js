// @vitest-environment node
//
// Ranked gate (js/rankedgate.js): the combined check for ranked availability.

import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock FEATURES (backend and rankedMatches)
let mockBackend = true;
let mockRankedFlag = false;
vi.mock('../../js/features.js', () => ({
  FEATURES: new Proxy({}, {
    get: function (_, prop) {
      if (prop === 'backend') return mockBackend;
      if (prop === 'rankedMatches') return mockRankedFlag;
      return false;
    }
  })
}));

// Mock rankedConfig
let mockRankedEnabled = false;
vi.mock('../../js/remoteconfig.js', () => ({
  rankedConfig: () => ({ enabled: mockRankedEnabled })
}));

// Mock ranked.isAvailable
let mockIsAvailable = true;
vi.mock('../../js/ranked.js', () => ({
  ranked: { isAvailable: () => mockIsAvailable }
}));

const { rankedLive } = await import('../../js/rankedgate.js');

beforeEach(function () {
  mockBackend = true;
  mockRankedFlag = false;
  mockRankedEnabled = false;
  mockIsAvailable = true;
});

describe('rankedLive', function () {
  it('is false when backend is off', function () {
    mockBackend = false;
    mockRankedEnabled = true;
    expect(rankedLive()).toBe(false);
  });

  it('is false when neither build flag nor remote config enables ranked', function () {
    expect(rankedLive()).toBe(false);
  });

  it('is true when remote config enables ranked and backend is available', function () {
    mockRankedEnabled = true;
    expect(rankedLive()).toBe(true);
  });

  it('is true when build flag enables ranked and backend is available', function () {
    mockRankedFlag = true;
    expect(rankedLive()).toBe(true);
  });

  it('is false when ranked is enabled but client is not available', function () {
    mockRankedEnabled = true;
    mockIsAvailable = false;
    expect(rankedLive()).toBe(false);
  });

  it('remote config can turn ranked on without the build flag', function () {
    mockRankedFlag = false;
    mockRankedEnabled = true;
    expect(rankedLive()).toBe(true);
  });
});
