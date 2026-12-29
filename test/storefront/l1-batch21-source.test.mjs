import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('L1 batch21', () => {
  it('product page explains a canceled quick-buy checkout, uncached', () => {
    const page = read('src/pages/products/[slug].astro');
    expect(page).toContain("Astro.url.searchParams.get('canceled') === '1'");
    expect(page).toContain('Checkout canceled — no payment was taken.');
    expect(page).toContain('checkoutCanceled) Astro.response.headers.set');
  });

  it('account order list echoes the order note from one batch query', () => {
    const page = read('src/pages/account/index.astro');
    expect(page).toContain('getCheckoutNotes(env.DB, orders.map((o) => o.public_id))');
    expect(page).toContain("'Order note'");
  });

  it('admin order detail shows email delivery state incl. dead rows', () => {
    const page = read('src/pages/admin/orders/[id].astro');
    expect(page).toContain('listOrderNotifications(env.DB, order.id)');
    expect(page).toContain('Email delivery');
    expect(page).toContain("n.state === 'dead'");
    const store = read('src/features/email/outboxStore.ts');
    expect(store).toContain('FROM order_notifications WHERE order_id = ?');
  });
});
