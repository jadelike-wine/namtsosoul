import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level guards for recently viewed (phase 1, localStorage only):
// the privacy/cache contract is the feature — no cookie, no server record,
// section hidden until the client proves there is history to show.
describe('recently viewed', () => {
  const read = (p) => readFileSync(p, 'utf8');
  const component = () => read('src/features/storefront/controls/RecentlyViewed.astro');

  it('ships hidden and renders only on the client', () => {
    const src = component();
    expect(src).toContain('hidden');
    expect(src).toContain('data-recently-viewed');
    expect(src).toContain('section.hidden = false');
    // Data via the public catalog API: same price/stock caliber as cards.
    expect(src).toContain("fetch('/api/products?limit=100'");
    // Names/prices go through textContent, never innerHTML.
    expect(src).not.toContain('innerHTML');
  });

  it('stores slugs only in localStorage, with a clear entry', () => {
    const src = component();
    expect(src).toContain('window.localStorage');
    expect(src).not.toContain('document.cookie');
    expect(src).toContain('data-recently-viewed-clear');
    expect(src).toContain('Clear history');
    expect(src).toContain('清除记录');
  });

  it('records physical products only and excludes the current piece', () => {
    const detail = read('src/design/ProductDetail.astro');
    expect(detail).toContain(
      '<RecentlyViewed currentSlug={model.slug} record={!isService} />',
    );
    expect(component()).toContain('slug !== currentSlug');
  });
});
