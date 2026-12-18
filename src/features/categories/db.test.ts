import { describe, it, expect } from 'vitest';
import { rootCategory, buildTree, flattenTree, type Category } from './db';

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

describe('rootCategory', () => {
  it('returns the category itself when it has no parent', () => {
    const cats = [category({ id: 1, name: 'Root' })];
    expect(rootCategory(cats, 1)?.id).toBe(1);
  });

  it('walks to the topmost ancestor across several levels', () => {
    const cats = [
      category({ id: 1, name: 'Himalayan Style' }),
      category({ id: 2, name: 'Malas', parent_id: 1 }),
      category({ id: 3, name: 'Mala Bracelets', parent_id: 2 }),
    ];
    expect(rootCategory(cats, 3)?.id).toBe(1);
    expect(rootCategory(cats, 2)?.id).toBe(1);
  });

  it('returns null for an id that is not in the list', () => {
    expect(rootCategory([category({ id: 1 })], 99)).toBeNull();
  });

  it('treats a dangling parent as the root instead of dropping the category', () => {
    const cats = [category({ id: 1, parent_id: 42 })];
    expect(rootCategory(cats, 1)?.id).toBe(1);
  });

  it('stops on a cycle rather than looping forever', () => {
    const cats = [
      category({ id: 1, parent_id: 2 }),
      category({ id: 2, parent_id: 1 }),
    ];
    expect([1, 2]).toContain(rootCategory(cats, 1)?.id);
  });
});

describe('category tree helpers', () => {
  it('builds a tree and flattens it to depth-tagged options in pre-order', () => {
    const cats = [
      category({ id: 1, name: 'B', public_id: 'cat_b' }),
      category({ id: 2, name: 'A', public_id: 'cat_a' }),
      category({ id: 3, name: 'A child', parent_id: 2, public_id: 'cat_c' }),
    ];
    const options = flattenTree(buildTree(cats));
    expect(options.map((o) => [o.name, o.depth])).toEqual([
      ['A', 0],
      ['A child', 1],
      ['B', 0],
    ]);
  });
});
