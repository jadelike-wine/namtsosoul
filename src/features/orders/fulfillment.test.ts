import { describe, it, expect } from 'vitest';
import { fulfillmentBlock } from './fulfillment';

const order = (status: string, refunded_cents = 0, amount_total_cents = 10000) => ({
  status,
  refunded_cents,
  amount_total_cents,
});

describe('fulfillmentBlock', () => {
  it('allows a paid order', () => {
    expect(fulfillmentBlock(order('paid'))).toBeNull();
  });

  it('allows a partially refunded paid order', () => {
    expect(fulfillmentBlock(order('paid', 4000))).toBeNull();
  });

  it('allows a zero-total paid order', () => {
    expect(fulfillmentBlock(order('paid', 0, 0))).toBeNull();
  });

  it('blocks an unpaid order', () => {
    expect(fulfillmentBlock(order('pending'))).toBe('unpaid');
  });

  it('blocks a fully refunded order by status and by amounts', () => {
    expect(fulfillmentBlock(order('refunded', 10000))).toBe('fully_refunded');
    // Amounts alone block even if status has not caught up.
    expect(fulfillmentBlock(order('paid', 10000))).toBe('fully_refunded');
    expect(fulfillmentBlock(order('paid', 12000))).toBe('fully_refunded');
  });
});
