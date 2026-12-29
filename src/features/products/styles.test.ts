import { describe, expect, it } from 'vitest';
import { summarizeVariants } from './styles';

const product = { id: 1, stock: 5, price_cents: 1000, compare_at_cents: 1500 };
const variant = (over: Record<string, unknown> = {}) => ({
  product_id: 1,
  price_cents: 1200,
  compare_at_cents: null,
  stock: 3,
  active: 1,
  is_style: 0,
  stock_shared: 0,
  ...over,
});

describe('summarizeVariants', () => {
  it('uses the product row when there are no variants', () => {
    expect(summarizeVariants(product, [])).toEqual({
      product_id: 1, price_cents: 1000, compare_at_cents: 1500,
      price_varies: false, in_stock: true, low_stock: true,
    });
    expect(summarizeVariants({ ...product, stock: 0 }, []).in_stock).toBe(false);
  });

  it('prices from the lowest purchasable variant and flags variation', () => {
    const summary = summarizeVariants(product, [
      variant({ price_cents: 900, stock: 0 }),
      variant({ price_cents: 1400, compare_at_cents: 1800 }),
      variant({ price_cents: 1600 }),
    ]);
    expect(summary).toEqual({
      product_id: 1, price_cents: 1400, compare_at_cents: 1800,
      price_varies: true, in_stock: true, low_stock: false,
    });
  });

  it('is sold out when every variant is, pricing from active variants', () => {
    const summary = summarizeVariants(product, [
      variant({ price_cents: 900, stock: 0 }),
      variant({ price_cents: 1100, stock: 0 }),
      variant({ price_cents: 700, active: 0 }),
    ]);
    expect(summary.in_stock).toBe(false);
    expect(summary.price_cents).toBe(900);
  });

  it('treats styles as the purchasable pool over size variants', () => {
    const summary = summarizeVariants(product, [
      variant({ is_style: 1, price_cents: 2000, stock: 0 }),
      variant({ is_style: 0, price_cents: 500, stock: 9 }),
    ]);
    expect(summary.in_stock).toBe(false);
    expect(summary.price_cents).toBe(2000);
  });

  it('keeps an all-disabled-styles product sold out', () => {
    const summary = summarizeVariants(product, [
      variant({ is_style: 1, active: 0, stock: 9 }),
    ]);
    expect(summary.in_stock).toBe(false);
  });

  it('draws shared-pool variants on product stock', () => {
    const rows = [variant({ stock: 0, stock_shared: 1 })];
    expect(summarizeVariants(product, rows).in_stock).toBe(true);
    expect(summarizeVariants({ ...product, stock: 0 }, rows).in_stock).toBe(false);
  });
});
