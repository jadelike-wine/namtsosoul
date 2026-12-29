import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('L1 batch18 source guards', () => {
  it('substring search also matches variant SKUs', () => {
    const s = read('src/features/products/search.ts');
    expect(s).toContain('FROM product_variants v');
    expect(s).toContain('v.sku LIKE ?');
    // Six LIKE patterns bound in both count and page queries.
    expect(s.match(/pattern, pattern, pattern, pattern, pattern, pattern/g)).toHaveLength(2);
  });

  it('product detail shows the shared new-arrival badge, sold-out wins', () => {
    expect(read('src/features/storefront/productDetail.ts')).toContain(
      'badge: soldOut ? undefined : newArrivalBadge(product, options.locale)',
    );
    expect(read('src/design/ProductDetail.astro')).toContain('model.badge');
  });

  it('footer brand mark matches the header rule', () => {
    const s = read('src/design/Footer.astro');
    expect(s).toContain('KailashWordmark');
    expect(s).toContain('footer-brand-emblem');
    expect(s).toContain("=== 'kailashorigin'");
  });
});
