import { describe, expect, it } from 'vitest';
import type { Product } from '../products/db';
import type { VariantSummary } from '../products/styles';
import { selectRelated } from './related';

const product = (id: number, overrides: Partial<Product> = {}): Product =>
  ({
    id,
    slug: `product-${id}`,
    stock: 5,
    requires_shipping: 1,
    ...overrides,
  }) as Product;

const summary = (productId: number, inStock: boolean): VariantSummary => ({
  product_id: productId,
  price_cents: 1000,
  compare_at_cents: null,
  price_varies: false,
  in_stock: inStock, low_stock: false,
});

describe('selectRelated', () => {
  it('keeps candidate order and caps at the target', () => {
    const candidates = [product(2), product(3), product(4), product(5), product(6)];
    expect(selectRelated(candidates, 1, new Map(), 4).map((p) => p.id)).toEqual([2, 3, 4, 5]);
  });

  it('drops the source product and duplicate ids from a stale stored list', () => {
    const candidates = [product(1), product(2), product(2), product(3)];
    expect(selectRelated(candidates, 1, new Map(), 4).map((p) => p.id)).toEqual([2, 3]);
  });

  it('excludes service products by slug and by requires_shipping', () => {
    const candidates = [
      product(2, { slug: 'butter-lamps-offered-at-jokhang-temple' }),
      product(3, { requires_shipping: 0 }),
      product(4),
    ];
    expect(selectRelated(candidates, 1, new Map(), 4).map((p) => p.id)).toEqual([4]);
  });

  it('excludes sold-out items by summary, backfilling from deeper candidates', () => {
    const candidates = [product(2), product(3), product(4), product(5), product(6)];
    const summaries = new Map([
      [2, summary(2, false)],
      [3, summary(3, true)],
      [4, summary(4, true)],
      [5, summary(5, true)],
      [6, summary(6, true)],
    ]);
    expect(selectRelated(candidates, 1, summaries, 4).map((p) => p.id)).toEqual([3, 4, 5, 6]);
  });

  it('falls back to product stock when no summary was read, and may come back short', () => {
    const candidates = [product(2, { stock: 0 }), product(3)];
    expect(selectRelated(candidates, 1, new Map(), 4).map((p) => p.id)).toEqual([3]);
  });
});
