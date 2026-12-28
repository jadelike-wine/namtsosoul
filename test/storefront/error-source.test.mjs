import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as a11y-source.test.mjs): these
// templates read request context, so they cannot render through
// AstroContainer; the guards catch deletion of the error-handling hooks.
describe('storefront error-handling hooks', () => {
  const layout = readFileSync('src/layouts/Layout.astro', 'utf8');

  it('cart posts are single-flight and network failures are never silent', () => {
    expect(layout).toContain('form.dataset.cartBusy');
    expect(layout).toContain('Network error — your cart was not updated');
    expect(layout).toContain('网络连接失败，购物车未更新');
  });

  it('404 offers home, collection, and search exits', () => {
    const notFound = readFileSync('src/design/NotFoundPage.astro', 'utf8');
    expect(notFound).toContain('href="/"');
    expect(notFound).toContain('href="/products"');
    expect(notFound).toContain('action="/search"');
    expect(notFound).toContain('name="q"');
  });

  it('storefront images fall back to the placeholder once on error', () => {
    const storeImage = readFileSync(
      'src/features/storefront/controls/StoreImage.astro',
      'utf8',
    );
    expect(storeImage).toContain("this.src='/placeholder.png'");
    expect(storeImage).toContain('this.dataset.fallback');
  });

  it('checkout and add-on submits guard against double submission', () => {
    const checkout = readFileSync('src/pages/checkout.astro', 'utf8');
    expect(checkout).toContain('form.dataset.checkoutBusy');
    const detail = readFileSync('src/design/ProductDetail.astro', 'utf8');
    expect(detail).toContain('if (button.disabled) return;');
  });
});
