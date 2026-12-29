import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// The order page reads request/DB context, so guard its UX hooks at source
// level (same rationale as checkout-source.test.mjs).
describe('order confirmation hooks', () => {
  const page = readFileSync('src/pages/order/[token].astro', 'utf8');
  const cart = readFileSync('src/pages/cart.astro', 'utf8');

  it('shows a derived customer status, not just "confirmed"', () => {
    expect(page).toContain('customerOrderStatus(order, locale)');
    expect(page).toContain('status.label');
    expect(page).toContain('2–5 个工作日');
  });

  it('reconciles the total like the confirmation email', () => {
    for (const row of ['order.shipping_cents > 0', 'order.discount_cents > 0', 'order.tax_cents > 0']) {
      expect(page).toContain(row);
    }
    expect(page).toContain("storeChinese ? '小计' : 'Subtotal'");
  });

  it('PayPal orders get the same bilingual page as every other rail', () => {
    expect(page).not.toContain("paypal ? 'Thank you for your order!'");
    expect(page).toContain("storeChinese ? '收货地址' : 'Shipping address'");
    expect(page).toContain("storeChinese ? '订单摘要' : 'Order summary'");
  });

  it('help links only render for published pages', () => {
    expect(page).toContain("getPublishedPageBySlug(env.DB, 'track-order')");
    expect(page).toContain("getPublishedPageBySlug(env.DB, 'contact')");
  });

  it('hosted-checkout cancel returns explain themselves on the cart', () => {
    expect(cart).toContain("searchParams.get('canceled') === '1'");
    expect(cart).toContain('结账已取消，未收取任何费用');
  });
});
