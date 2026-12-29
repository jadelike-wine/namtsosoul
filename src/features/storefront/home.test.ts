import { describe, expect, it } from 'vitest';
import { viewAllHref } from './home';
import type { Category } from '../categories/db';

const category = (slug: string, product_count?: number): Category => ({
  id: 1,
  name: slug,
  slug,
  parent_id: null,
  public_id: null,
  image_key: null,
  description: null,
  product_count,
  created_at: '2026-01-01',
});

describe('viewAllHref', () => {
  it('prefers the first candidate collection that has products', () => {
    const categories = [category('new', 3), category('new-drops', 5)];
    expect(viewAllHref(categories, ['new-drops', 'new'])).toBe('/categories/new-drops');
  });

  it('skips an empty candidate collection', () => {
    const categories = [category('new-drops', 0), category('new-arrivals', 2)];
    expect(viewAllHref(categories, ['new-drops', 'new-arrivals'])).toBe(
      '/categories/new-arrivals',
    );
  });

  it('falls back to the generic catalog instead of hiding the link', () => {
    expect(viewAllHref([category('bracelets', 4)], ['new-drops', 'new'])).toBe('/products');
    expect(viewAllHref([], ['kailash-selection'])).toBe('/products');
  });
});
