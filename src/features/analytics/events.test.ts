import { describe, expect, it } from 'vitest';
import { analyticsEventPayload, analyticsItem } from './events';

describe('analyticsItem', () => {
  it('builds a GA4 item in major units with quantity and variant', () => {
    expect(
      analyticsItem({ id: 'prod_1', name: 'Bracelet', priceMajor: 49.999, quantity: 2, variant: '16 cm' }),
    ).toEqual({ item_id: 'prod_1', item_name: 'Bracelet', price: 50, quantity: 2, item_variant: '16 cm' });
  });

  it('refuses items that cannot be reported honestly', () => {
    expect(analyticsItem({ id: ' ', name: 'x', priceMajor: 1 })).toBeNull();
    expect(analyticsItem({ id: 'prod_1', name: '', priceMajor: 1 })).toBeNull();
    expect(analyticsItem({ id: 'prod_1', name: 'x', priceMajor: -1 })).toBeNull();
    expect(analyticsItem({ id: 'prod_1', name: 'x', priceMajor: Number.NaN })).toBeNull();
  });

  it('truncates long names and clamps quantity instead of dropping the item', () => {
    const item = analyticsItem({ id: 'prod_1', name: 'n'.repeat(140), priceMajor: 10, quantity: 500 });
    expect(item?.item_name).toHaveLength(100);
    expect(item?.quantity).toBe(99);
  });
});

describe('analyticsEventPayload', () => {
  it('derives value from the items so the headline matches its lines', () => {
    const payload = analyticsEventPayload('usd', [
      { item_id: 'prod_1', item_name: 'Bracelet', price: 50, quantity: 2 },
      { item_id: 'prod_2', item_name: 'Blessing', price: 38 },
    ]);
    expect(payload).toEqual({
      currency: 'USD',
      value: 138,
      items: [
        { item_id: 'prod_1', item_name: 'Bracelet', price: 50, quantity: 2 },
        { item_id: 'prod_2', item_name: 'Blessing', price: 38 },
      ],
    });
  });

  it('sends nothing for a bad currency or no items', () => {
    expect(analyticsEventPayload('dollars', [{ item_id: 'p', item_name: 'x', price: 1 }])).toBeNull();
    expect(analyticsEventPayload('USD', [])).toBeNull();
  });
});
