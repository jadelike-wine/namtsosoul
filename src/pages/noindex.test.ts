import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Transactional / personal / search pages must never be indexed: they carry
// no public content, and order-token URLs are private links.
const NOINDEX_PAGES = [
  'src/pages/search.astro',
  'src/pages/cart.astro',
  'src/pages/checkout.astro',
  'src/pages/express.astro',
  'src/pages/order/[token].astro',
  'src/pages/404.astro',
];

describe('noindex on transactional pages', () => {
  it.each(NOINDEX_PAGES)('%s passes noindex to Layout', (path) => {
    expect(readFileSync(path, 'utf8')).toMatch(/<Layout noindex[\s>]/);
  });

  it('robots.txt disallows account and order-token paths', () => {
    const robots = readFileSync('src/pages/robots.txt.ts', 'utf8');
    expect(robots).toContain('Disallow: /account');
    expect(robots).toContain('Disallow: /order/');
  });

  it('search result summary is a live status region', () => {
    const search = readFileSync('src/pages/search.astro', 'utf8');
    expect(search.match(/role="status"/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
