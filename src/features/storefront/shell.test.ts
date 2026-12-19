import { describe, expect, it } from 'vitest';
import { categoryNavigation } from './shell';
import type { Category } from '../categories/db';

const category = (over: Partial<Category> & { id: number }): Category => ({
  name: `Category ${over.id}`,
  slug: `category-${over.id}`,
  parent_id: null,
  public_id: null,
  image_key: null,
  description: null,
  created_at: '2026-01-01',
  ...over,
});

describe('categoryNavigation', () => {
  it('shows populated roots and their populated children', () => {
    const links = categoryNavigation([
      category({ id: 1, name: 'Categories', slug: 'categories', product_count: 3 }),
      category({ id: 2, name: 'Bracelets', slug: 'bracelets', parent_id: 1, product_count: 2 }),
      category({ id: 3, name: 'Empty', slug: 'empty', parent_id: 1, product_count: 0 }),
      category({ id: 4, name: 'Materials', slug: 'materials', product_count: 1 }),
    ]);

    expect(links.map((link) => link.text)).toEqual(['Categories', 'Materials']);
    expect(links[0]?.dropdown?.columns[0]?.links).toEqual([
      { text: 'Bracelets', href: '/categories/bracelets' },
    ]);
  });

  it('keeps a parent visible when only a descendant has products', () => {
    const links = categoryNavigation([
      category({ id: 1, name: 'Material Poetry', slug: 'material-poetry', product_count: 2 }),
      category({ id: 2, name: 'Sacred Metals', slug: 'sacred-metals', parent_id: 1, product_count: 2 }),
      category({ id: 3, name: 'Silver', slug: 'silver', parent_id: 2, product_count: 2 }),
    ]);

    expect(links[0]?.text).toBe('Material Poetry');
    expect(links[0]?.dropdown?.columns[0]?.links).toEqual([
      { text: 'Sacred Metals', href: '/categories/sacred-metals' },
    ]);
  });

  it('returns no automatic navigation when every category is empty', () => {
    expect(categoryNavigation([category({ id: 1, product_count: 0 })])).toEqual([]);
  });
});
