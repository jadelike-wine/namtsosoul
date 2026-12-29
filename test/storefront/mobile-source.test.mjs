import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as a11y-source.test.mjs): the
// mobile touch-target / input-font floors live in component <style> blocks
// and utility classes that no unit render exercises at a phone viewport.
// These catch a regression back under 40px targets or 16px input text
// (the iOS focus-zoom threshold).
describe('mobile touch targets and input floors', () => {
  it('pagination links keep a 44px hit area', () => {
    const source = readFileSync('src/features/storefront/controls/CatalogPagination.astro', 'utf8');
    expect(source).toContain('inline-flex min-h-11 items-center px-3');
  });

  it('catalog chips and sort links stay at or above 40px', () => {
    const catalog = readFileSync('src/design/Catalog.astro', 'utf8');
    expect(catalog).toContain('min-height: 2.75rem');
    expect(catalog).toContain('padding-block: 0.85rem');
    const category = readFileSync('src/pages/categories/[slug].astro', 'utf8');
    expect(category).toContain('padding-block: 0.85rem');
  });

  it('cart quantity controls keep 44px buttons and 16px input text', () => {
    for (const file of ['src/pages/cart.astro', 'src/pages/partials/cart.astro']) {
      const source = readFileSync(file, 'utf8');
      expect(source).toContain('py-2 text-center text-base');
      expect(source).toContain('inline-flex min-h-11 items-center px-1');
    }
  });

  it('purchase form inputs render at 16px so iOS does not focus-zoom', () => {
    const form = readFileSync('src/features/storefront/controls/ProductPurchaseForm.astro', 'utf8');
    for (const selector of ['.wrist-size-input', '.wrist-size-unit', '.qty-input', '.item-note textarea']) {
      const rule = form.slice(form.indexOf(`${selector} {`));
      expect(rule.slice(0, rule.indexOf('}'))).toContain('font-size: 1rem');
    }
    expect(form).toContain('.size-units span { display: flex; align-items: center; min-height: 2.5rem;');
    expect(form).toContain('width: 2.75rem; height: 2.75rem; margin-right: -.875rem');
  });

  it('gallery dots keep a 44px hit area', () => {
    const detail = readFileSync('src/design/ProductDetail.astro', 'utf8');
    expect(detail).toContain('.gallery-dot) { display: inline-flex; align-items: center; justify-content: center; width: 2.75rem; height: 2.75rem;');
  });

  it('express country select renders at 16px', () => {
    for (const file of ['src/pages/express.astro', 'src/pages/cart.astro']) {
      const source = readFileSync(file, 'utf8');
      expect(source).toContain('px-2 py-2.5 text-base normal-case');
    }
  });

  it('markdown tables scroll inside the column instead of overflowing', () => {
    const base = readFileSync('src/styles/base.css', 'utf8');
    const rule = base.slice(base.indexOf('.markdown-content table {\n  /*'));
    expect(rule.slice(0, rule.indexOf('}'))).toContain('overflow-x: auto');
  });

  it('layouts opt into the safe area and base.css pads for it', () => {
    for (const file of ['src/layouts/Layout.astro', 'src/layouts/AdminLayout.astro']) {
      expect(readFileSync(file, 'utf8')).toContain('viewport-fit=cover');
    }
    const base = readFileSync('src/styles/base.css', 'utf8');
    expect(base).toContain('env(safe-area-inset-left)');
    expect(base).toContain('[data-cart-panel]');
    expect(base).toContain('env(safe-area-inset-bottom)');
  });
});
