// tests/e2e/helpers.js
// Shared helpers for the browser tests.

/**
 * Open the app and get past the first-run tutorial.
 *
 * A fresh browser profile shows a full-screen onboarding overlay that
 * intercepts every click, so tests must dismiss it before interacting.
 */
export async function openApp(page, path = '/', opts = {}) {
  // (the lessons behind the red dots would cover the screen whenever a test taps a menu for the first time: off unless asked for)
  if (!opts.lessons) await page.addInitScript(() => { try { localStorage.setItem('dx_lessons_off', '1'); } catch (e) { /* ignore */ } });
  await page.goto(path);
  // The first-run tutorial opens a moment after the page has loaded, later still on a slow hosted runner. Checking for it
  // straight away found nothing, so the tutorial then appeared over the page and swallowed the test's first click. Wait
  // until the app has either opened the tutorial or recorded that it was already completed.
  await page.waitForFunction(() => !!document.querySelector('#tutorialOverlay.active') || !!(window.__storage && window.__storage.get && window.__storage.get('firstRunComplete')), null, { timeout: 8000 }).catch(() => {});
  for (let i = 0; i < 10; i++) {
    if (!(await page.locator('#tutCloseBtn').isVisible().catch(() => false))) break;
    await closeTutorial(page);
  }
  await page.locator('#tutorialOverlay').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  await dismissDailyReward(page);
  // (the one-time pointer at the review section on the first results screen would otherwise cover it)
  if (!/noReviewTipSkip/.test(path)) await page.evaluate(() => { try { if (window.__storage) window.__storage.set('reviewTipSeen', true); } catch (e) { /* not a debug page */ } });
}

/** Close the tutorial the way a player does: the × in the corner, then "Exit tutorial" on the warning. */
export async function closeTutorial(page) {
  await page.locator('#tutCloseBtn').click();
  await page.locator('#tutExitYes').click();
}

/**
 * The daily reward screen shows once a day, a moment after the tutorial. Claim it
 * so it does not sit on top of the page. (Day 7 is a chest, which needs a second tap.)
 */
export async function dismissDailyReward(page) {
  const overlay = page.locator('#dailyReward');
  try {
    await overlay.waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    return;
  }
  for (let i = 0; i < 3 && (await overlay.isVisible().catch(() => false)); i++) {
    await overlay.locator('button').click();
    await page.waitForTimeout(1200);
  }
}

/** True when this browser can create a WebGL context (the 3D game needs it). */
export async function hasWebGL(page) {
  return page.evaluate(() => {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  });
}
