// @vitest-environment node
//
// Referral banner logic (js/referralbanner.js): show once per redemption, dismissible, persists across launches.
// Uses the localStorage mock installed by tests/unit/setup.js (not replaceable via assignment).

import { describe, it, expect, beforeEach } from 'vitest';
import { shouldShowReferralBanner, dismissReferralBanner, noteManualReferralClaim, resetReferralBannerForTest } from '../../js/referralbanner.js';

var CLAIMED_KEY = 'dx_referral_claimed';

describe('referral banner', function () {
  beforeEach(function () {
    // Clear everything the setup.js mock holds, then remove our specific keys
    localStorage.clear();
    resetReferralBannerForTest();
  });

  it('does not show when there is no claim', function () {
    expect(shouldShowReferralBanner()).toBe(false);
  });

  it('does not show when the claim failed', function () {
    localStorage.setItem(CLAIMED_KEY, JSON.stringify({ code: 'abcdef012345', ok: false, at: 1000 }));
    expect(shouldShowReferralBanner()).toBe(false);
  });

  it('shows after a successful claim', function () {
    localStorage.setItem(CLAIMED_KEY, JSON.stringify({ code: 'abcdef012345', ok: true, at: 1000 }));
    expect(shouldShowReferralBanner()).toBe(true);
  });

  it('does not show after the banner is dismissed', function () {
    localStorage.setItem(CLAIMED_KEY, JSON.stringify({ code: 'abcdef012345', ok: true, at: 1000 }));
    expect(shouldShowReferralBanner()).toBe(true);
    dismissReferralBanner();
    expect(shouldShowReferralBanner()).toBe(false);
  });

  it('shows again after a new, later claim', function () {
    localStorage.setItem(CLAIMED_KEY, JSON.stringify({ code: 'abcdef012345', ok: true, at: 1000 }));
    dismissReferralBanner();
    expect(shouldShowReferralBanner()).toBe(false);
    // A second claim at a later time
    localStorage.setItem(CLAIMED_KEY, JSON.stringify({ code: '0123456789ab', ok: true, at: 2000 }));
    expect(shouldShowReferralBanner()).toBe(true);
  });

  it('noteManualReferralClaim writes the claim and makes the banner show', function () {
    expect(shouldShowReferralBanner()).toBe(false);
    noteManualReferralClaim('abcdef012345');
    expect(shouldShowReferralBanner()).toBe(true);
  });

  it('persists across reads (simulating a relaunch)', function () {
    localStorage.setItem(CLAIMED_KEY, JSON.stringify({ code: 'abcdef012345', ok: true, at: 1000 }));
    // First "launch"
    expect(shouldShowReferralBanner()).toBe(true);
    // Simulate relaunch: the data is still in localStorage
    expect(shouldShowReferralBanner()).toBe(true);
    dismissReferralBanner();
    // After dismiss, even on next "launch"
    expect(shouldShowReferralBanner()).toBe(false);
  });
});
