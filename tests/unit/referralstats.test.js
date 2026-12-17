// @vitest-environment node
//
// Local referral share counter (js/referralstats.js).
// Uses the localStorage mock installed by tests/unit/setup.js (not replaceable via assignment).

import { describe, it, expect, beforeEach } from 'vitest';
import { countReferralShare, getReferralShareCount, resetReferralShareCount } from '../../js/referralstats.js';

describe('referral share counter', function () {
  beforeEach(function () {
    localStorage.clear();
    resetReferralShareCount();
  });

  it('starts at zero', function () {
    expect(getReferralShareCount()).toBe(0);
  });

  it('increments on each call', function () {
    countReferralShare();
    expect(getReferralShareCount()).toBe(1);
    countReferralShare();
    countReferralShare();
    expect(getReferralShareCount()).toBe(3);
  });

  it('resets to zero', function () {
    countReferralShare();
    countReferralShare();
    expect(getReferralShareCount()).toBe(2);
    resetReferralShareCount();
    expect(getReferralShareCount()).toBe(0);
  });

  it('persists across reads', function () {
    countReferralShare();
    // simulate re-reading
    expect(getReferralShareCount()).toBe(1);
    countReferralShare();
    expect(getReferralShareCount()).toBe(2);
  });
});
