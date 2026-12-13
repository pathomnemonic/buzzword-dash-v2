import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('CSS that has crashed a browser engine', () => {
  const arcade = readFileSync('css/arcade.css', 'utf8');

  it('the PLAY button glow is a box-shadow, not an animated filter (an animated drop-shadow filter crashed the page in the WebKit build the nightly e2e tests use)', () => {
    const m = /@keyframes playBreathe\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/.exec(arcade);
    expect(m, 'playBreathe keyframes').toBeTruthy();
    expect(m[1]).not.toMatch(/filter\s*:/);
    expect(m[1]).toMatch(/box-shadow\s*:/);
    // each step keeps the button's own two shadows, or the glow would replace its raised look
    expect((m[1].match(/0 9px 0 var\(--ink\)/g) || []).length).toBe(2);
  });
});
