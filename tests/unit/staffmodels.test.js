import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

describe('every character model a staffed obstacle can ask for is shipped', () => {
  it('lists only files that exist in public/models', () => {
    const src = readFileSync('js/game/obstacles.js', 'utf8');
    const files = [...src.matchAll(/staff:\s*\[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/'([^']+\.glb)'/g)].map((x) => x[1]));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(existsSync('public/models/' + f), f).toBe(true);
  });
});
