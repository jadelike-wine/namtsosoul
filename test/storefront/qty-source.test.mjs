import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as stock/button-source): quantity
// controls live on the product page, cart page and cart drawer, and the
// calibers must not drift apart again.
describe('quantity controls', () => {
  const read = (p) => readFileSync(p, 'utf8');
  const form = () => read('src/features/storefront/controls/ProductPurchaseForm.astro');

  it('disables the product stepper at its bounds and announces steps', () => {
    const src = form();
    expect(src).toContain('button.disabled = Number(button.dataset.qtyStep) < 0 ? value <= min : value >= max');
    expect(src).toContain('.qty-stepper button:disabled');
    expect(src).toContain('role="status" data-qty-status');
    expect(src).toContain("status.textContent = zh ? `数量 ${qty.value}` : `Quantity ${qty.value}`");
    // Typing past a bound re-syncs the steppers too, not just clicking.
    expect(src).toContain("qty.addEventListener('input', syncSteppers)");
  });

  it('caps a blessing service at one everywhere, matching the cart route', () => {
    expect(read('src/features/storefront/productDetail.ts')).toContain(
      'maxQty: isAddonServiceSlug(product.slug) ? 1 : CART_QTY_MAX',
    );
    for (const p of ['src/pages/cart.astro', 'src/pages/partials/cart.astro']) {
      expect(read(p)).toContain('max={isAddonServiceSlug(l.product.slug) ? 1 : 99}');
    }
    // The server still forces one copy however the quantity arrived.
    expect(read('src/pages/api/cart.ts')).toContain(
      'const qty = parsedQty !== null && isAddonServiceSlug(product.slug) ? 1 : parsedQty;',
    );
  });

  it('gives cart quantity fields the same keyboard contract as the product page', () => {
    for (const p of ['src/pages/cart.astro', 'src/pages/partials/cart.astro']) {
      const src = read(p);
      const field = src.match(/<input[^>]*name="qty"[^>]*>/s)?.[0] ?? '';
      expect(field, p).toContain('type="number"');
      expect(field, p).toContain('min="0"');
      expect(field, p).toContain('step="1"');
      expect(field, p).toContain('required');
      expect(field, p).toContain('inputmode="numeric"');
    }
    const field = form().match(/<input[^>]*name="qty"[^>]*>/s)?.[0] ?? '';
    expect(field).toContain('inputmode="numeric"');
    expect(field).toContain('max={model.maxQty}');
  });

  it('never caps quantity at a stock-pool size in markup', () => {
    // Exact stock stays server-side; the field cap is the cart-wide maximum.
    expect(form()).not.toContain('availableStock');
    expect(read('src/features/storefront/productDetail.ts')).not.toContain('maxQty: stock');
  });
});
