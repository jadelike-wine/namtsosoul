import { describe, it, expect } from 'vitest';
import { sitemapLocs } from './sitemap.xml';

const origin = 'https://shop.example';
const data = {
  categories: [{ slug: 'hats' }],
  products: [{ slug: 'beanie' }],
  pages: [{ slug: 'about' }],
};

describe('sitemapLocs', () => {
  // `/` is the brand home and `/products` the catalog: different pages,
  // each canonical to itself, so the sitemap lists both.
  it('lists both the brand home and the catalog', () => {
    const locs = sitemapLocs(origin, null, data);
    expect(locs[0]).toBe(`${origin}/`);
    expect(locs[1]).toBe(`${origin}/products`);
  });

  // With `/` taken over, it renders the chosen target and canonicals to it — so
  // listing `/` would be a non-canonical duplicate of a URL already in the
  // sitemap, and the real catalog would be absent altogether.
  it('lists the catalog at /products once the home page is overridden', () => {
    const locs = sitemapLocs(origin, 'page:3', data);
    expect(locs[0]).toBe(`${origin}/products`);
    expect(locs).not.toContain(`${origin}/`);
  });

  it('covers every category, product, and published page', () => {
    const locs = sitemapLocs(origin, null, data);
    expect(locs).toContain(`${origin}/categories/hats`);
    expect(locs).toContain(`${origin}/products/beanie`);
    expect(locs).toContain(`${origin}/pages/about`);
    expect(locs).toHaveLength(5);
  });

  it('never emits a duplicate URL', () => {
    for (const home of [null, 'page:3', 'product:9']) {
      const locs = sitemapLocs(origin, home, data);
      expect(new Set(locs).size).toBe(locs.length);
    }
  });
});

import { sitemapEntries, sitemapLastmod } from './sitemap.xml';

describe('sitemapEntries lastmod', () => {
  it('emits lastmod only for pages with a maintained updated_at', () => {
    const entries = sitemapEntries(origin, null, {
      categories: [{ slug: 'hats' }],
      products: [{ slug: 'beanie' }],
      pages: [{ slug: 'about', updated_at: '2026-12-01 08:30:00' }, { slug: 'faq' }],
    });
    const byLoc = new Map(entries.map((e) => [e.loc, e.lastmod]));
    expect(byLoc.get(`${origin}/pages/about`)).toBe('2026-12-01T08:30:00Z');
    expect(byLoc.get(`${origin}/pages/faq`)).toBeUndefined();
    // Products/categories have no updated_at column — no fabricated date.
    expect(byLoc.get(`${origin}/products/beanie`)).toBeUndefined();
    expect(byLoc.get(`${origin}/categories/hats`)).toBeUndefined();
    expect(byLoc.get(`${origin}/`)).toBeUndefined();
  });

  it('drops unparseable timestamps instead of emitting them', () => {
    expect(sitemapLastmod('not a date')).toBeUndefined();
    expect(sitemapLastmod(null)).toBeUndefined();
    expect(sitemapLastmod('')).toBeUndefined();
  });
});
