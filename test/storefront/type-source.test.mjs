import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as mobile-source.test.mjs): the
// type system is system font stacks in token files, so the regressions to
// catch are a stack losing its CJK faces, a hardcoded Arial bypassing the
// token, and money columns losing tabular figures.
describe('type stacks and numeric figures', () => {
  it('storefront and admin stacks name CJK sans and serif faces', () => {
    for (const file of ['src/design/tokens.css', 'src/styles/admin.css']) {
      const source = readFileSync(file, 'utf8');
      for (const face of ['PingFang SC', 'Microsoft YaHei', 'Songti SC', 'SimSun']) {
        expect(source, `${file} missing ${face}`).toContain(face);
      }
    }
    const email = readFileSync('src/features/email/layout.ts', 'utf8');
    expect(email).toContain('PingFang SC');
    expect(email).toContain('Songti SC');
  });

  it('no component hardcodes Arial instead of the sans token', () => {
    for (const file of [
      'src/design/ProductDetail.astro',
      'src/features/auth/CustomerPasswordForm.astro',
    ]) {
      expect(readFileSync(file, 'utf8')).not.toContain('font-family: Arial');
    }
  });

  it('order and checkout money columns use tabular figures', () => {
    const order = readFileSync('src/pages/order/[token].astro', 'utf8');
    expect(order).toContain('<td class="px-4 py-2 tabular-nums">{it.quantity}</td>');
    const paypal = readFileSync('src/pages/checkout/paypal.astro', 'utf8');
    expect(paypal).toContain('id="checkout-subtotal" class="tabular-nums"');
    expect(paypal).toContain('id="checkout-shipping-cost" class="tabular-nums"');
    const adminOrder = readFileSync('src/pages/admin/orders/[id].astro', 'utf8');
    expect(adminOrder).toContain('class="font-medium tabular-nums"');
  });

  it('headings balance and body copy avoids lone final words', () => {
    const base = readFileSync('src/styles/base.css', 'utf8');
    expect(base).toContain('text-wrap: balance');
    expect(base).toContain('text-wrap: pretty');
  });
});
