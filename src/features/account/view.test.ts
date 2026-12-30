import { describe, it, expect } from 'vitest';
import {
  accountOrderItemsLabel,
  accountOrderStatus,
  accountOrdersPageHref,
  accountTabHref,
  accountTimeZoneLabel,
  orderCountLabel,
  parseAccountTab,
} from './view';

describe('parseAccountTab', () => {
  it('defaults to orders when no tab is given', () => {
    expect(parseAccountTab(null)).toBe('orders');
    expect(parseAccountTab(undefined)).toBe('orders');
    expect(parseAccountTab('')).toBe('orders');
  });

  it('parses the explicit profile tab', () => {
    expect(parseAccountTab('profile')).toBe('profile');
  });

  it('falls back to orders for unknown or differently-cased values', () => {
    expect(parseAccountTab('orders')).toBe('orders');
    expect(parseAccountTab('PROFILE')).toBe('orders');
    expect(parseAccountTab('settings')).toBe('orders');
    expect(parseAccountTab('profile ')).toBe('orders');
  });
});

describe('account tab and pagination hrefs', () => {
  it('keeps orders as the bare /account URL and marks profile with ?tab=profile', () => {
    expect(accountTabHref('orders')).toBe('/account');
    expect(accountTabHref('profile')).toBe('/account?tab=profile');
  });

  it('omits page 1 and emits ?page=N for later pages', () => {
    expect(accountOrdersPageHref(1)).toBe('/account');
    expect(accountOrdersPageHref(2)).toBe('/account?page=2');
    expect(accountOrdersPageHref(20)).toBe('/account?page=20');
  });
});

describe('accountOrderStatus', () => {
  const order = (overrides: Partial<Parameters<typeof accountOrderStatus>[0]> = {}) => ({
    status: 'paid',
    amount_total_cents: 5000,
    refunded_cents: 0,
    ...overrides,
  });

  it('labels a paid order through the shared status translation', () => {
    expect(accountOrderStatus(order(), 'en')).toBe('paid');
    expect(accountOrderStatus(order(), 'zh-CN')).toBe('已支付');
  });

  it('labels a full refund from the order status', () => {
    const refunded = order({ status: 'refunded', refunded_cents: 5000 });
    expect(accountOrderStatus(refunded, 'en')).toBe('refunded');
    expect(accountOrderStatus(refunded, 'zh-CN')).toBe('已退款');
  });

  it('calls out a partial refund ahead of the payment status', () => {
    const partial = order({ refunded_cents: 1500 });
    expect(accountOrderStatus(partial, 'en')).toBe('Partially refunded');
    expect(accountOrderStatus(partial, 'zh-CN')).toBe('部分退款');
  });

  it('does not treat a zero-total order with no refund as partial', () => {
    expect(accountOrderStatus(order({ amount_total_cents: 0 }), 'en')).toBe('paid');
  });

  it('keeps unknown statuses visible rather than blanking them', () => {
    expect(accountOrderStatus(order({ status: 'pending' }), 'en')).toBe('pending');
    expect(accountOrderStatus(order({ status: 'pending' }), 'zh-CN')).toBe('pending');
  });
});

describe('orderCountLabel', () => {
  it('pluralizes English counts', () => {
    expect(orderCountLabel(0, 'en')).toBe('0 orders');
    expect(orderCountLabel(1, 'en')).toBe('1 order');
    expect(orderCountLabel(3, 'en')).toBe('3 orders');
  });

  it('uses the Chinese measure word without pluralization', () => {
    expect(orderCountLabel(0, 'zh-CN')).toBe('共 0 笔订单');
    expect(orderCountLabel(1, 'zh-CN')).toBe('共 1 笔订单');
    expect(orderCountLabel(3, 'zh-CN')).toBe('共 3 笔订单');
  });
});

describe('accountTimeZoneLabel', () => {
  it('names the store zone in both locales', () => {
    expect(accountTimeZoneLabel('America/Los_Angeles', 'en')).toBe(
      'Times shown in store time (America/Los_Angeles)',
    );
    expect(accountTimeZoneLabel('Asia/Shanghai', 'zh-CN')).toBe(
      '时间按商店时区（Asia/Shanghai）显示',
    );
  });

  it('falls back to a generic caption for a blank zone', () => {
    expect(accountTimeZoneLabel('', 'en')).toBe('Times shown in store time');
    expect(accountTimeZoneLabel('  ', 'zh-CN')).toBe('时间按商店时区显示');
    expect(accountTimeZoneLabel(null, 'en')).toBe('Times shown in store time');
    expect(accountTimeZoneLabel(undefined, 'zh-CN')).toBe('时间按商店时区显示');
  });
});

describe('accountOrderItemsLabel', () => {
  it('names the first two items with quantities and counts the rest', () => {
    expect(
      accountOrderItemsLabel(
        [
          { name: 'Mountain Bracelet', quantity: 2 },
          { name: 'Ring', quantity: 1 },
          { name: 'Blessing', quantity: 1 },
        ],
        'en',
      ),
    ).toBe('Mountain Bracelet \u00d72, Ring, +1 more');
    expect(
      accountOrderItemsLabel(
        [
          { name: '手串', quantity: 1 },
          { name: '戒指', quantity: 3 },
          { name: '祝福', quantity: 1 },
        ],
        'zh-CN',
      ),
    ).toBe('手串、戒指 \u00d73、等 1 件');
  });

  it('omits the line when there is nothing honest to show', () => {
    expect(accountOrderItemsLabel([], 'en')).toBeNull();
    expect(accountOrderItemsLabel([{ name: '  ', quantity: 1 }], 'en')).toBeNull();
    expect(accountOrderItemsLabel([{ name: 'Ring', quantity: 1 }], 'en')).toBe('Ring');
  });
});
