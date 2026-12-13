// tests/e2e/gameplay.spec.js
// Plays a real run in the browser: this catches wiring failures (no render
// loop, dead buttons) that unit tests cannot.

import { test, expect } from '@playwright/test';
import { openApp, hasWebGL } from './helpers.js';

test.describe('Gameplay', () => {
  // The runner is 3D. Only Chromium has a reliable software WebGL in headless CI.
  test.skip(({ browserName }) => browserName !== 'chromium', 'runner needs WebGL (verified in Chromium)');

  test('starting a run shows clues and three answer lanes', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await openApp(page);
    test.skip(!(await hasWebGL(page)), 'WebGL unavailable in this environment');
    await page.locator('.btn-play').click();

    await expect(page.locator('#buzzText')).not.toHaveText('GET READY', { timeout: 20000 });
    await expect(page.locator('#answerRow > *')).toHaveCount(3);
    expect(errors).toEqual([]);
  });

  test('the score on screen climbs by itself as the runner covers distance', async ({ page }) => {
    await openApp(page);
    test.skip(!(await hasWebGL(page)), 'WebGL unavailable in this environment');
    await page.locator('.btn-play').click();
    await expect(page.locator('#buzzText')).not.toHaveText('GET READY', { timeout: 20000 });
    const read = async () => parseInt(await page.locator('#hudScore').textContent(), 10) || 0;
    const first = await read();
    const seen = new Set([first]);
    for (let i = 0; i < 8; i++) { await page.waitForTimeout(250); seen.add(await read()); }
    expect(await read(), 'no answer has been given, so distance alone raised it').toBeGreaterThan(first);
    expect(seen.size, 'it changes several times in two seconds, not in one jump').toBeGreaterThan(3);
  });

  test('pause shows the pause screen and Resume takes it away', async ({ page }) => {
    await openApp(page);
    test.skip(!(await hasWebGL(page)), 'WebGL unavailable in this environment');
    await page.locator('.btn-play').click();
    await expect(page.locator('#buzzText')).not.toHaveText('GET READY', { timeout: 20000 });
    await page.locator('#pauseBtn').click();
    await expect(page.locator('#pauseOverlay')).toHaveClass(/active/);
    await page.locator('#resumeBtn').click();
    await expect(page.locator('#pauseOverlay')).not.toHaveClass(/active/);
  });

  test('the 3D scene actually renders (canvas is not blank)', async ({ page }) => {
    await openApp(page);
    test.skip(!(await hasWebGL(page)), 'WebGL unavailable in this environment');
    await page.locator('.btn-play').click();
    await expect(page.locator('#buzzText')).not.toHaveText('GET READY', { timeout: 20000 });

    // Sample the WebGL canvas: a rendered track has many distinct colors.
    const distinct = await page.evaluate(async () => {
      // Sample right after the renderer's own frame so the drawing buffer is valid.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const src = document.querySelector('#gameContainer canvas');
      const copy = document.createElement('canvas');
      copy.width = 64;
      copy.height = 48;
      const ctx = copy.getContext('2d');
      ctx.drawImage(src, 0, 0, 64, 48);
      const data = ctx.getImageData(0, 0, 64, 48).data;
      const colors = new Set();
      for (let i = 0; i < data.length; i += 4) colors.add((data[i] >> 4) + ',' + (data[i + 1] >> 4) + ',' + (data[i + 2] >> 4));
      return colors.size;
    });
    expect(distinct).toBeGreaterThan(8);
  });
});

test.describe('Settings and screens', () => {
  test('settings toggles work from the keyboard', async ({ page }) => {
    await openApp(page);
    await page.locator('#settingsBtn').click();
    await page.locator('.settings-card[data-section="look"]').click();
    const toggle = page.getByRole('switch', { name: /Colorblind/ });
    await toggle.focus();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Space');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('body')).toHaveClass(/colorblind/);
  });

  test('the leaderboard screen explains when it is not configured', async ({ page }) => {
    test.skip(process.env.VITE_NO_BACKEND === '1', 'needs Versus or Friends, which the no-backend build does not have');
    await openApp(page);
    await page.locator('#leaderboardBtn').click();
    await expect(page.locator('#leaderboardContent')).toContainText(/not set up|Connecting|sign in/i);
  });

  test('a flashcard session can be started and answered', async ({ page }) => {
    await openApp(page);
    await page.locator('#homeFlashcardsBtn').click();
    await page.locator('#flashcardBtn').click();
    await page.getByRole('button', { name: /Flip cards/ }).click();
    await expect(page.locator('#flashcardContent')).toContainText(/Card 1 of/);
    await page.getByRole('button', { name: 'Show Answer' }).click();
    await page.getByRole('button', { name: /Got it/ }).click();
    await expect(page.locator('#flashcardContent')).toContainText(/Card 2 of/);
  });

  test('an exam simulation can be completed', async ({ page }) => {
    await openApp(page);
    await page.locator('#homeChallengeBtn').click();
    await page.locator('#examBtn').click();
    await page.getByRole('radio', { name: '10' }).click();
    await page.getByRole('radio', { name: 'Untimed' }).click();
    await page.getByRole('button', { name: /Start exam/ }).click();
    await expect(page.locator('#examContent')).toContainText(/Question 1 of 10/);
    await page.getByRole('button', { name: /End exam now/ }).click();
    await page.locator('.tut-buttons .btn-primary').click(); // (the in-app "Submit your exam?" dialog)
    await expect(page.locator('#examContent')).toContainText(/Exam complete/);
  });
});

test.describe('Without WebGL', () => {
  // ?webgl=off simulates a browser that cannot create a WebGL context.
  test('the notice does not push Filters, PLAY or Speed off the screen', async ({ page }) => {
    test.slow(); // (it opens the app three times; on a hosted runner each open takes several seconds)
    for (const [w, h] of [[320, 568], [390, 780]]) {
      await page.setViewportSize({ width: w, height: h });
      await openApp(page, '/?webgl=off');
      await expect(page.locator('#webglNotice')).toBeVisible();
      for (const sel of ['#filtersBtn', '.btn-play', '#speedBtn']) {
        const b = await page.locator(sel).boundingBox();
        expect(b.x, sel + ' at ' + w).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, sel + ' at ' + w).toBeLessThanOrEqual(w);
        expect(b.width, sel + ' must keep a usable width at ' + w).toBeGreaterThan(60);
      }
    }
    // and on a landscape phone Home still ends above the tab bar
    await page.setViewportSize({ width: 800, height: 360 });
    await openApp(page, '/?webgl=off');
    const gaps = await page.evaluate(() => {
      const nav = document.getElementById('bottomNav').getBoundingClientRect().top;
      return ['#homeChallengeBtn', '#homeFlashcardsBtn', '#multiplayerBtn', '.btn-play'].map((s) => nav - document.querySelector(s).getBoundingClientRect().bottom);
    });
    gaps.forEach((g) => expect(g).toBeGreaterThanOrEqual(-1));
  });

  test('the app still works and explains that the runner is unavailable', async ({ page }) => {
    await openApp(page, '/?webgl=off');
    await expect(page.locator('#webglNotice')).toContainText(/WebGL/);
    await page.locator('.btn-play').click();
    await expect(page.locator('body')).toContainText(/needs WebGL/);
    await page.locator('#homeFlashcardsBtn').click();
    await page.locator('#flashcardBtn').click();
    await page.getByRole('button', { name: /Flip cards/ }).click();
    await expect(page.locator('#flashcardContent')).toContainText(/Card 1 of/);
  });
});
