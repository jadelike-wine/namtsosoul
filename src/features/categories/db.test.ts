import { describe, it, expect } from 'vitest';
import {
  ancestorTrail,
  cardCategoryNames,
  categoriesWithProducts,
  categoryHasProducts,
  categoryDepth,
  rootCategory,
  buildTree,
  flattenTree,
  type Category,
} from './db';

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

describe('ancestorTrail', () => {
  it('returns root-to-self order from a loaded tree', () => {
    const cats = [
      category({ id: 1, name: 'Root' }),
      category({ id: 2, parent_id: 1 }),
      category({ id: 3, parent_id: 2 }),
      category({ id: 4 }),
    ];
    expect(ancestorTrail(cats, 3).map((c) => c.id)).toEqual([1, 2, 3]);
    expect(ancestorTrail(cats, 1).map((c) => c.id)).toEqual([1]);
    expect(ancestorTrail(cats, 99)).toEqual([]);
  });

  it('stops on cycles and dangling parents', () => {
    const cyclic = [category({ id: 1, parent_id: 2 }), category({ id: 2, parent_id: 1 })];
    expect(ancestorTrail(cyclic, 1).map((c) => c.id)).toEqual([2, 1]);
    expect(ancestorTrail([category({ id: 1, parent_id: 42 })], 1).map((c) => c.id)).toEqual([1]);
  });
});

describe('categoryDepth', () => {
  it('counts levels below the top-level ancestor', () => {
    const cats = [
      category({ id: 1 }),
      category({ id: 2, parent_id: 1 }),
      category({ id: 3, parent_id: 2 }),
    ];

    expect(categoryDepth(cats, 1)).toBe(0);
    expect(categoryDepth(cats, 3)).toBe(2);
  });

  it('returns -1 for an id outside the list', () => {
    expect(categoryDepth([category({ id: 1 })], 99)).toBe(-1);
  });
});

describe('cardCategoryNames', () => {
  const cats = [
    category({ id: 1, name: 'Bracelets' }),
    category({ id: 2, name: 'Himalaya Turquoise', parent_id: 1 }),
    category({ id: 3, name: 'Turquoise Bracelets', parent_id: 2 }),
    category({ id: 4, name: 'Rings' }),
    category({ id: 5, name: 'Silver Rings', parent_id: 4 }),
    category({ id: 6, name: 'Gold Rings', parent_id: 4 }),
  ];

  it('puts the most specific categories first and caps the list', () => {
    // The assigned list carries a root, a middle node and a leaf; the card
    // shows the leaf and the next-most-specific category, never the root first.
    expect(cardCategoryNames([cats[0]!, cats[1]!, cats[2]!], cats)).toEqual([
      'Turquoise Bracelets',
      'Himalaya Turquoise',
    ]);
  });

  it('prefers leaves over deeper non-leaf branches', () => {
    const deep = [
      category({ id: 10, name: 'Root' }),
      category({ id: 11, name: 'Middle', parent_id: 10 }),
      category({ id: 12, name: 'Deep middle', parent_id: 11 }),
      category({ id: 13, name: 'Leaf', parent_id: 10 }),
      category({ id: 14, name: 'Deep leaf', parent_id: 12 }),
    ];

    expect(cardCategoryNames([deep[2]!, deep[3]!], deep)).toEqual(['Leaf', 'Deep middle']);
  });

  it('ranks siblings by name so the two chosen are stable', () => {
    expect(cardCategoryNames([cats[5]!, cats[4]!], cats)).toEqual(['Gold Rings', 'Silver Rings']);
  });

  it('falls back to a broad category when that is all the product has', () => {
    expect(cardCategoryNames([cats[0]!], cats)).toEqual(['Bracelets']);
  });

  it('deduplicates names case-insensitively', () => {
    const dupes = [
      category({ id: 20, name: 'Rings' }),
      category({ id: 21, name: 'RINGS', parent_id: 20 }),
      category({ id: 22, name: 'Bracelets' }),
    ];

    // The child ranks first (leaf, deeper); its parent's name is the same
    // category word in another case and must not become a second chip.
    expect(cardCategoryNames(dupes, dupes)).toEqual(['RINGS', 'Bracelets']);
  });

  it('returns nothing without categories or with a non-positive limit', () => {
    expect(cardCategoryNames([], cats)).toEqual([]);
    expect(cardCategoryNames([cats[0]!], cats, 0)).toEqual([]);
    expect(cardCategoryNames([cats[0]!], cats, -1)).toEqual([]);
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

describe('product-backed visibility', () => {
  it('keeps categories with active products and hides empty branches', () => {
    const populated = category({ id: 1, product_count: 2 });
    const empty = category({ id: 2, product_count: 0 });
    const unknown = category({ id: 3 });

    expect(categoryHasProducts(populated)).toBe(true);
    expect(categoryHasProducts(empty)).toBe(false);
    expect(categoryHasProducts(unknown)).toBe(true);
    expect(categoriesWithProducts([populated, empty])).toEqual([populated]);
  });
});
