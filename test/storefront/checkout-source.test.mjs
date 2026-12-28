import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Checkout pages read request context, so guard the UX hooks at source level
// (same rationale as a11y-source.test.mjs).
describe('checkout form hooks', () => {
  const inApp = readFileSync('src/pages/checkout.astro', 'utf8');
  const paypal = readFileSync('src/pages/checkout/paypal.astro', 'utf8');
  const browser = readFileSync('src/features/payments/paypal/browser.ts', 'utf8');

  it('in-app checkout offers address autofill tokens', () => {
    for (const token of [
      'autocomplete="email"', 'autocomplete="shipping name"',
      'autocomplete="shipping address-line1"', 'autocomplete="shipping address-level2"',
      'autocomplete="shipping address-level1"', 'autocomplete="shipping postal-code"',
      'autocomplete="shipping country"',
    ]) expect(inApp).toContain(token);
  });

  it('in-app checkout ties each error to its field', () => {
    expect(inApp).toContain('role="alert"');
    expect(inApp).toContain("aria-describedby={fieldErrors.email ? 'checkout-error-email' : undefined}");
    expect(inApp).toContain('id="checkout-error-postal"');
    // Region/postal requirements follow the destination, shared with PayPal.
    expect(inApp).toContain('REGION_REQUIRED.includes(addr.country)');
    expect(inApp).toContain('POSTAL_REQUIRED.includes(addr.country)');
  });

  it('PayPal checkout is bilingual like the rest of the storefront', () => {
    expect(paypal).toContain("tr('Shipping address', '配送地址')");
    expect(paypal).toContain("tr('Order summary', '订单摘要')");
    expect(paypal).toContain("data-locale={zh ? 'zh-CN' : 'en'}");
    expect(browser).toContain("form.dataset.locale === 'zh-CN'");
  });

  it('both checkouts reassure guests no account is needed', () => {
    expect(inApp).toContain('无需注册账户');
    expect(paypal).toContain('无需注册账户');
  });
});
