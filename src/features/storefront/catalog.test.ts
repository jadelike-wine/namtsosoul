import { describe, expect, it } from 'vitest';
import { buildPaginationModel, buildSortModel, catalogHref, resultRange } from './catalog';

describe('catalog sort links', () => {
  it('names the direction each link will apply', () => {
    const model = buildSortModel('/products', 'price', 'asc');
    expect(model.options).toEqual([
      expect.objectContaining({ label: 'Newest', current: false, direction: null, nextDirection: 'desc' }),
      expect.objectContaining({
        label: 'Price',
        current: true,
        direction: 'asc',
        nextDirection: 'desc',
        href: '/products?sort=price&dir=desc',
      }),
      expect.objectContaining({ label: 'Name', current: false, direction: null, nextDirection: 'asc' }),
    ]);
  });

  it('preserves sort across category chips, keeping dir explicit', () => {
    expect(catalogHref('/categories/bracelets', 'price', 'asc')).toBe(
      '/categories/bracelets?sort=price&dir=asc',
    );
    expect(catalogHref('/categories/bracelets', 'price', 'desc')).toBe(
      '/categories/bracelets?sort=price&dir=desc',
    );
    expect(catalogHref('/products', 'newest', 'desc')).toBe('/products');
    expect(catalogHref('/products', 'newest', 'asc')).toBe('/products?dir=asc');
  });

  it('pagination keeps a non-default price direction explicit', () => {
    const model = buildPaginationModel('/products', 1, 3, 'price', 'desc');
    expect(model.nextHref).toBe('/products?sort=price&dir=desc&page=2');
    expect(buildPaginationModel('/products', 1, 3, 'price', 'asc').nextHref).toBe(
      '/products?sort=price&dir=asc&page=2',
    );
  });
});

describe('resultRange', () => {
  it('reports the inclusive range and clamps the last page', () => {
    expect(resultRange(1, 24, 50)).toEqual({ from: 1, to: 24 });
    expect(resultRange(3, 24, 50)).toEqual({ from: 49, to: 50 });
    expect(resultRange(1, 24, 0)).toEqual({ from: 0, to: 0 });
  });
});
