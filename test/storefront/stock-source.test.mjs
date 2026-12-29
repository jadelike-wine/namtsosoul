import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as price/button-source): stock
// presentation is spread across card, selector, detail, purchase form and
// cart surfaces. These lock the unified calibers from the stock audit.
describe('stock presentation', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('uses one sold-out wording on storefront surfaces', () => {
    expect(read('src/design/ProductCard.astro')).toContain(
      '<Localized en="Sold out" zh="已售罄" />',
    );
    expect(read('src/design/ProductSelector.astro')).toContain(
      '<Localized en="Sold out" zh="已售罄" />',
    );
    expect(read('src/pages/cart.astro')).toContain("tr('Sold out', '已售罄')");
    expect(read('src/pages/partials/cart.astro')).toContain(
      "storeChinese ? '已售罄' : 'Sold out'",
    );
    // Admin inventory filter keeps its own term; storefront never says 缺货.
    for (const p of ['src/pages/cart.astro', 'src/pages/partials/cart.astro']) {
      expect(read(p)).not.toContain('缺货');
      expect(read(p)).not.toContain('Out of stock');
    }
  });

  it('announces sold out on selector thumbnails, not just the badge', () => {
    const selector = read('src/design/ProductSelector.astro');
    expect(selector).toContain('soldOutLabel');
    expect(selector).toContain("item.inStock ? '' : ` (${soldOutLabel})`");
    const home = read('src/design/Home.astro');
    expect(home.match(/soldOutLabel=\{zh \? '已售罄' : 'Sold out'\}/g)).toHaveLength(2);
  });

  it('shows low stock across variant/style pools without publishing counts', () => {
    const detail = read('src/features/storefront/productDetail.ts');
    expect(detail).toContain('poolsLowStock(stockPools)');
    expect(detail).not.toContain("lowStock: !hasStyles && !hasVariants");
    // Cart-wide cap (no exact stock in markup); blessing services cap at 1.
    expect(detail).toContain('maxQty: isAddonServiceSlug(product.slug) ? 1 : CART_QTY_MAX');
  });

  it('keeps sold-out options unselectable in the purchase form', () => {
    const form = read('src/features/storefront/controls/ProductPurchaseForm.astro');
    expect(form).toContain('disabled={variant.soldOut}');
    expect(form).toContain("style.soldOut && (zh ? '（售罄）' : ' (sold out)')");
    expect(form).toContain('disabled={!canBuy}');
  });
});
