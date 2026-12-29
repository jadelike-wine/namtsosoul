import { describe, expect, it } from 'vitest';
import { customerOrderStatus } from './customerStatus';

const base = {
  status: 'paid',
  fulfillment_status: 'unfulfilled',
  refunded_cents: 0,
  amount_total_cents: 10000,
};

describe('customerOrderStatus', () => {
  it('distinguishes preparing from shipped', () => {
    expect(customerOrderStatus(base, 'en')).toEqual({
      key: 'preparing',
      label: 'Preparing your order',
    });
    expect(customerOrderStatus(base, 'zh-CN').label).toBe('备货中');
    const shipped = { ...base, fulfillment_status: 'fulfilled' };
    expect(customerOrderStatus(shipped, 'en')).toEqual({ key: 'shipped', label: 'Shipped' });
    expect(customerOrderStatus(shipped, 'zh-CN').label).toBe('已发货');
  });

  it('refund states win over fulfillment', () => {
    const partial = { ...base, fulfillment_status: 'fulfilled', refunded_cents: 2500 };
    expect(customerOrderStatus(partial, 'en').key).toBe('partially_refunded');
    expect(customerOrderStatus(partial, 'zh-CN').label).toBe('部分退款');
    const full = { ...base, status: 'refunded', refunded_cents: 10000 };
    expect(customerOrderStatus(full, 'en').label).toBe('Refunded');
    expect(customerOrderStatus(full, 'zh-CN').label).toBe('已退款');
  });

  it('a zero-total order is not fully refunded', () => {
    const free = { ...base, amount_total_cents: 0 };
    expect(customerOrderStatus(free, 'en').key).toBe('preparing');
  });

  it('unknown payment statuses pass through the shared label lookup', () => {
    const odd = { ...base, status: 'future' };
    expect(customerOrderStatus(odd, 'en')).toEqual({ key: 'other', label: 'future' });
  });
});
