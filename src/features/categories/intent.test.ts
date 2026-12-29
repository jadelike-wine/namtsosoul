import { describe, expect, it } from 'vitest';
import type { Category } from './db';
import { intentCategories, isIntentRootCategory } from './intent';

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

const tree = [
  category({ id: 1, name: 'Blessings by Intention', slug: 'blessings-by-intention' }),
  category({ id: 2, name: 'Wealth', slug: 'wealth', parent_id: 1 }),
  category({ id: 3, name: 'Protection', slug: 'protection', parent_id: 1 }),
  category({ id: 4, name: 'Wealth Bracelets', slug: 'wealth-bracelets', parent_id: 2 }),
  category({ id: 5, name: 'Himalaya Turquoise', slug: 'himalaya-turquoise' }),
  category({ id: 6, name: 'Turquoise Bracelets', slug: 'turquoise-bracelets', parent_id: 5 }),
];

describe('intentCategories', () => {
  it('keeps only categories whose top-level ancestor is the intent root', () => {
    const assigned = [tree[3]!, tree[5]!, tree[2]!];

    expect(intentCategories(tree, assigned, 'Blessings by Intention').map((c) => c.name)).toEqual([
      'Wealth Bracelets',
      'Protection',
    ]);
  });

  it('includes the root itself when a product is assigned to it', () => {
    expect(intentCategories(tree, [tree[0]!], 'Blessings by Intention')).toEqual([tree[0]]);
  });

  it('matches the root name ignoring case and repeated whitespace', () => {
    const assigned = [tree[1]!, tree[5]!];

    expect(
      intentCategories(tree, assigned, '  blessings   BY intention ').map((c) => c.slug),
    ).toEqual(['wealth']);
  });

  it('accepts the root slug as the configured value', () => {
    expect(
      intentCategories(tree, [tree[3]!, tree[5]!], 'blessings-by-intention').map((c) => c.slug),
    ).toEqual(['wealth-bracelets']);
  });

  it('returns nothing when no intent root is configured', () => {
    for (const root of ['', '   ', null, undefined]) {
      expect(intentCategories(tree, [tree[1]!], root)).toEqual([]);
    }
  });

  it('returns nothing when the product has no categories', () => {
    expect(intentCategories(tree, [], 'Blessings by Intention')).toEqual([]);
  });

  it('does not let a same-named nested category stand in for a top-level root', () => {
    const nested = [
      category({ id: 10, name: 'Other collection', slug: 'other' }),
      category({
        id: 11,
        name: 'Blessings by Intention',
        slug: 'other-blessings',
        parent_id: 10,
      }),
    ];

    expect(intentCategories(nested, [nested[1]!], 'Blessings by Intention')).toEqual([]);
  });

  it('uses the assigned list as the tree when the caller has no full list', () => {
    // A self-contained hierarchy: the product's own categories include the
    // root, so the climb still reaches it without the store-wide list.
    const assigned = [tree[2]!, tree[0]!, tree[1]!, tree[3]!];

    expect(intentCategories([], assigned, 'Blessings by Intention').map((c) => c.slug)).toEqual([
      'protection',
      'blessings-by-intention',
      'wealth',
      'wealth-bracelets',
    ]);
  });

  it('survives a cyclic parent chain without hanging or claiming a root', () => {
    const cyclic = [
      category({ id: 20, name: 'Wealth', slug: 'wealth', parent_id: 21 }),
      category({ id: 21, name: 'Protection', slug: 'protection', parent_id: 20 }),
    ];

    expect(intentCategories(cyclic, [cyclic[0]!], 'Blessings by Intention')).toEqual([]);
  });

  it('does not hang on a dangling parent when the name matches', () => {
    const dangling = [
      category({ id: 30, name: 'Blessings by Intention', parent_id: 99 }),
      category({ id: 31, name: 'Wealth', parent_id: 30 }),
    ];

    expect(intentCategories(dangling, [dangling[1]!], 'Blessings by Intention')).toEqual([
      dangling[1],
    ]);
  });
});

describe('isIntentRootCategory', () => {
  it('matches only the top-level root, by name or slug', () => {
    expect(isIntentRootCategory(tree[0]!, 'Blessings by Intention')).toBe(true);
    expect(isIntentRootCategory(tree[0]!, 'blessings-by-intention')).toBe(true);
    expect(isIntentRootCategory(tree[1]!, 'Blessings by Intention')).toBe(false);
    expect(isIntentRootCategory(tree[4]!, 'Blessings by Intention')).toBe(false);
    expect(isIntentRootCategory(tree[0]!, '')).toBe(false);
    const nested = category({ id: 40, name: 'Blessings by Intention', parent_id: 5 });
    expect(isIntentRootCategory(nested, 'Blessings by Intention')).toBe(false);
  });
});
