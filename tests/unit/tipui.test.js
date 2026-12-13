import { describe, it, expect, vi, beforeEach } from 'vitest';

let buy;
vi.mock('../../js/tipjar.js', () => ({
  tipProducts: () => Promise.resolve([{ id: 'tip_small', label: 'Small', price: '$1.99' }]),
  buyTip: (id) => buy(id)
}));
vi.mock('../../js/analytics/index.js', () => ({ track: () => {} }));

async function openAndTap() {
  const { openTipJar } = await import('../../js/tipui.js');
  openTipJar(() => {});
  await Promise.resolve(); await Promise.resolve();
  document.querySelector('[data-product="tip_small"]').click();
  await new Promise((r) => setTimeout(r, 0));
  return document.querySelector('#tipJar [role="status"]').textContent;
}

describe('the tip jar message after a tap', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('does not promise "not charged" for a purchase the store is still processing', async () => {
    buy = () => Promise.resolve({ ok: false, error: 'pending' });
    const msg = await openAndTap();
    expect(msg).toMatch(/still processing/i);
    expect(msg).not.toMatch(/not been charged/i);
  });

  it('says it did not go through for a plain failure, and stays quiet on a cancel', async () => {
    buy = () => Promise.resolve({ ok: false, error: 'failed' });
    expect(await openAndTap()).toMatch(/did not go through/i);
    document.body.innerHTML = '';
    buy = () => Promise.resolve({ ok: false, cancelled: true, error: 'cancelled' });
    expect(await openAndTap()).toBe('');
  });

  it('does not promise the app is free forever', async () => {
    buy = () => Promise.resolve({ ok: true });
    const { openTipJar } = await import('../../js/tipui.js');
    openTipJar();
    expect(document.getElementById('tipJar').textContent).not.toMatch(/always will be|forever/i);
  });
});
