import { describe, expect, it } from 'vitest';
import { discountFlagPercent, discountShare } from './discountFlag';

const order = (over: Partial<Parameters<typeof discountShare>[0]> = {}) => ({
  amount_total_cents: 10000,
  shipping_cents: 1500,
  tax_cents: 0,
  discount_cents: 0,
  ...over,
});

describe('discountShare', () => {
  it('measures the discount against the pre-discount subtotal, not the total', () => {
    // Subtotal 8500 + 8500 discount = 17000 pre-discount; shipping excluded.
    expect(discountShare(order({ discount_cents: 8500 }))).toBeCloseTo(0.5);
    // Tax is not merchandise either.
    expect(
      discountShare(order({ amount_total_cents: 11000, tax_cents: 1000, discount_cents: 8500 })),
    ).toBeCloseTo(0.5);
  });

  it('returns null without a discount or with unusable figures', () => {
    expect(discountShare(order())).toBeNull();
    expect(discountShare(order({ discount_cents: -5 }))).toBeNull();
    expect(discountShare(order({ discount_cents: Number.NaN }))).toBeNull();
    expect(
      discountShare(order({ amount_total_cents: 0, shipping_cents: 0, discount_cents: 0 })),
    ).toBeNull();
  });
});

describe('discountFlagPercent', () => {
  it('flags only discounts deeper than half the subtotal', () => {
    expect(discountFlagPercent(order({ discount_cents: 8500 }))).toBeNull(); // exactly 50%
    expect(discountFlagPercent(order({ discount_cents: 1000 }))).toBeNull();
    // $0 merchandise order: paid only shipping.
    expect(
      discountFlagPercent(order({ amount_total_cents: 1500, discount_cents: 8500 })),
    ).toBe(100);
    expect(discountFlagPercent(order({ discount_cents: 17000 }))).toBe(67);
  });
});
