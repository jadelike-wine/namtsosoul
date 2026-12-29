import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as a11y-source.test.mjs): print
// rendering has no unit-render surface. The storefront is ivory on charcoal,
// so losing the print block means pages — the order confirmation above all —
// print near-invisible once the browser drops backgrounds.
describe('print stylesheet', () => {
  const base = readFileSync('src/styles/base.css', 'utf8');
  const print = base.slice(base.indexOf('@media print'));

  it('forces a light paper palette over the dark canvas', () => {
    expect(print).toContain('--color-paper: #ffffff');
    expect(print).toContain('background: #ffffff !important');
    expect(print).toContain('color: #111111 !important');
  });

  it('hides interactive chrome but not in-content headers', () => {
    expect(print).toContain('[data-site-header]');
    expect(print).toContain('body > footer');
    expect(print).toContain('[data-cart-drawer]');
    expect(print).toContain('[data-print-hide]');
    // A bare `header` selector would also drop the catalog/account heads.
    expect(print).not.toMatch(/^\s*header,/m);
  });

  it('prints only the primary gallery image, without carousel controls', () => {
    expect(print).toContain('.gallery-slide ~ .gallery-slide');
    expect(print).toContain('.gallery-dots');
    expect(print).toContain('.gallery-zoom');
  });

  it('spells out external link targets and avoids orphan headings', () => {
    expect(print).toContain("main a[href^='http']::after");
    expect(print).toContain('break-after: avoid');
    expect(print).toContain('@page');
  });
});

describe('share and print controls', () => {
  it('order confirmation offers print/save-as-PDF, hidden on paper', () => {
    const order = readFileSync('src/pages/order/[token].astro', 'utf8');
    expect(order).toContain('data-print-order');
    expect(order).toContain('data-print-hide');
    expect(order).toContain('window.print()');
  });

  it('share copy-link falls back to a prompt instead of failing silently', () => {
    for (const file of ['src/pages/products/[slug].astro', 'src/pages/pages/[slug].astro']) {
      const source = readFileSync(file, 'utf8');
      expect(source).toContain('window.prompt(title, url)');
      expect(source).toContain('navigator.share');
    }
    const detail = readFileSync('src/design/ProductDetail.astro', 'utf8');
    expect(detail).toContain('data-share-label aria-live="polite"');
  });
});
