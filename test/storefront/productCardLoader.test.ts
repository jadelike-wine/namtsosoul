import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import type { Category } from '../../src/features/categories/db';
import type { Product } from '../../src/features/products/db';

/**
 * The list path must stay batched: one categoriesForProducts read for the whole
 * grid (plus at most one listCategories when no tree was already loaded), never
 * a query per card. These tests pin that contract on the shared loader.
 */

const mocks = vi.hoisted(() => ({
  categoriesForProducts: vi.fn(),
  listCategories: vi.fn(),
  variantSummaries: vi.fn(),
  listCardImageAlts: vi.fn(),
}));

vi.mock('../../src/features/products/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/features/products/db')>();
  return { ...actual, listCardImageAlts: mocks.listCardImageAlts };
});

vi.mock('../../src/features/products/styles', () => ({
  variantSummaries: mocks.variantSummaries,
}));

vi.mock('../../src/features/categories/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/features/categories/db')>();
  return {
    ...actual,
    categoriesForProducts: mocks.categoriesForProducts,
    listCategories: mocks.listCategories,
  };
});

const { loadProductCards } = await import('../../src/features/storefront/productCard');

const product = (n: number, overrides: Partial<Product> = {}): Product => ({
  id: n,
  public_id: `prod_k7m2qx8vn${n}`,
  name: `Item ${n}`,
  slug: `item-${n}`,
  description: null,
  short_description: null,
  tags: null,
  specs_json: null,
  design_story: null,
  price_cents: 1000 + n,
  currency: 'usd',
  image_key: null,
  file_key: null,
  file_name: null,
  file_mime: null,
  file_size_bytes: null,
  stock: 5,
  active: 1,
  variant_label: null,
  weight_grams: null,
  requires_shipping: 1,
  related_ids: null,
  created_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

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
  category({ id: 1, name: 'Bracelets', slug: 'bracelets' }),
  category({ id: 2, name: 'Turquoise Bracelets', slug: 'turquoise-bracelets', parent_id: 1 }),
  category({ id: 3, name: 'Rings', slug: 'rings' }),
];

describe('loadProductCards', () => {
  beforeEach(() => {
    mocks.categoriesForProducts.mockReset();
    mocks.listCategories.mockReset();
    mocks.variantSummaries.mockReset().mockResolvedValue(new Map());
    mocks.listCardImageAlts.mockReset().mockResolvedValue(new Map());
  });

  it('reads the whole grid’s categories in one bulk query, never per card', async () => {
    mocks.categoriesForProducts.mockResolvedValue(
      new Map<number, Category[]>([
        [1, [tree[1]!, tree[0]!]],
        [2, [tree[2]!]],
      ]),
    );
    mocks.listCategories.mockResolvedValue(tree);

    const cards = await loadProductCards(
      {} as D1Database,
      [product(1, { tags: 'Turquoise, Handwoven' }), product(2), product(3)],
      { currency: 'usd' },
    );

    expect(mocks.categoriesForProducts).toHaveBeenCalledTimes(1);
    expect(mocks.variantSummaries).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.arrayContaining([expect.objectContaining({ id: 1 })]));
    expect(mocks.categoriesForProducts).toHaveBeenCalledWith(expect.anything(), [1, 2, 3]);
    expect(mocks.listCategories).toHaveBeenCalledTimes(1);
    expect(cards).toHaveLength(3);
    expect(cards[0]!.chips).toEqual([
      'Turquoise Bracelets',
      'Bracelets',
      'Turquoise',
      'Handwoven',
    ]);
    expect(cards[1]!.chips).toEqual(['Rings']);
    expect(cards[2]!.chips).toEqual([]);
  });

  it('reuses a category tree the caller already loaded', async () => {
    mocks.categoriesForProducts.mockResolvedValue(new Map<number, Category[]>([[1, [tree[1]!]]]));

    const cards = await loadProductCards({} as D1Database, [product(1)], {
      currency: 'usd',
      categoryTree: tree,
    });

    expect(mocks.categoriesForProducts).toHaveBeenCalledTimes(1);
    expect(mocks.listCategories).not.toHaveBeenCalled();
    expect(cards[0]!.chips).toEqual(['Turquoise Bracelets']);
  });

  it('makes no category reads at all for an empty product list', async () => {
    await expect(
      loadProductCards({} as D1Database, [], { currency: 'usd' }),
    ).resolves.toEqual([]);

    expect(mocks.categoriesForProducts).not.toHaveBeenCalled();
    expect(mocks.listCategories).not.toHaveBeenCalled();
  });

  it('gives the leading priorityCount cards the LCP image treatment', async () => {
    mocks.categoriesForProducts.mockResolvedValue(new Map());
    mocks.listCategories.mockResolvedValue(tree);

    const cards = await loadProductCards(
      {} as D1Database,
      [product(1), product(2), product(3)],
      { currency: 'usd', priorityCount: 1 },
    );

    expect(cards.map((card) => card.image.priority)).toEqual([true, false, false]);
  });

  it('reads card image alts in one bulk query and falls back to the name', async () => {
    mocks.categoriesForProducts.mockResolvedValue(new Map());
    mocks.listCategories.mockResolvedValue(tree);
    mocks.listCardImageAlts.mockResolvedValue(new Map([[1, 'Authored alt']]));

    const cards = await loadProductCards({} as D1Database, [product(1), product(2)], {
      currency: 'usd',
    });

    expect(mocks.listCardImageAlts).toHaveBeenCalledTimes(1);
    expect(mocks.listCardImageAlts).toHaveBeenCalledWith(expect.anything(), [1, 2]);
    expect(cards[0]!.image.alt).toBe('Authored alt');
    expect(cards[1]!.image.alt).toBe('Item 2');
  });

  it('still exposes tags alone when a product has no categories', async () => {
    mocks.categoriesForProducts.mockResolvedValue(new Map());
    mocks.listCategories.mockResolvedValue(tree);

    const cards = await loadProductCards({} as D1Database, [product(1, { tags: 'Turquoise' })], {
      currency: 'usd',
    });

    expect(cards[0]!.chips).toEqual(['Turquoise']);
  });
});
