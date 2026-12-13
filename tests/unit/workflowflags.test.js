import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

const read = (f) => readFileSync('.github/workflows/' + f, 'utf8');

describe('the browser test builds expose the debug hooks, and shipped builds never do', () => {
  it('ci.yml and e2e-nightly.yml build with VITE_FEATURE_DEBUG and VITE_FEATURE_LOCKER_ITEMS on', () => {
    for (const f of ['ci.yml', 'e2e-nightly.yml']) {
      const text = read(f);
      expect(text, f).toMatch(/VITE_FEATURE_DEBUG:\s*'1'/);
      expect(text, f).toMatch(/VITE_FEATURE_LOCKER_ITEMS:\s*'1'/);
    }
  });

  it('the workflows that build what players receive leave the debug and capture hooks off', () => {
    for (const f of ['deploy.yml', 'android.yml', 'ios.yml']) {
      if (!existsSync('.github/workflows/' + f)) continue;
      const text = read(f);
      expect(text, f).not.toMatch(/VITE_FEATURE_DEBUG:\s*'?1/);
      expect(text, f).not.toMatch(/VITE_FEATURE_CAPTURE:\s*'?1/);
    }
    const codemagic = readFileSync('codemagic.yaml', 'utf8');
    expect(codemagic).not.toMatch(/VITE_FEATURE_(DEBUG|CAPTURE)\s*:\s*'?1/);
  });
});
