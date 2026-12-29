import { describe, it, expect } from 'vitest';
import {
  parseOrderFilters,
  orderFilterClause,
  hasOrderFilters,
  orderFilterParams,
} from './filter';

const parse = (qs: string) => parseOrderFilters(new URLSearchParams(qs));

describe('parseOrderFilters', () => {
  it('reads each supported filter', () => {
    const f = parse('status=refunded&fulfillment=fulfilled&method=lightning&review=1');
    expect(f).toEqual({
      status: 'refunded',
      fulfillment: 'fulfilled',
      method: 'lightning',
      review: true,
      search: null,
      from: null,
      to: null,
      dateError: null,
    });
  });

  it('drops values that are not on the whitelist', () => {
    const f = parse('status=bogus&fulfillment=maybe&method=bogus&review=yes');
    expect(f).toEqual({
      status: null, fulfillment: null, method: null, review: false,
      search: null, from: null, to: null, dateError: null,
    });
  });

  it('accepts PayPal as a payment method filter', () => {
    expect(parse('method=paypal').method).toBe('paypal');
    expect(orderFilterClause(parse('method=paypal'))).toEqual({
      where: 'WHERE payment_method = ?',
      params: ['paypal'],
    });
  });

  it('is empty with no params', () => {
    expect(hasOrderFilters(parse(''))).toBe(false);
    expect(hasOrderFilters(parse('status=paid'))).toBe(true);
  });
});

describe('orderFilterClause', () => {
  it('builds no clause when nothing is filtered', () => {
    expect(orderFilterClause(parse(''))).toEqual({ where: '', params: [] });
  });

  it('never interpolates a caller value into SQL', () => {
    // The injection attempt is rejected by the whitelist outright, so it can
    // reach neither the clause nor the bound params.
    const f = parse("status=' OR 1=1--&method=' OR 1=1--");
    const { where, params } = orderFilterClause(f);
    expect(where).toBe('');
    expect(params).toEqual([]);
  });

  it('binds every value it does accept', () => {
    const { where, params } = orderFilterClause(parse('fulfillment=fulfilled&method=demo'));
    expect(where).toBe('WHERE fulfillment_status = ? AND payment_method = ?');
    expect(params).toEqual(['fulfilled', 'demo']);
  });

  it('derives partial refunds from the amounts, not orders.status', () => {
    // status only stores pending/paid/refunded, so a partial refund is not
    // representable there at all.
    const { where } = orderFilterClause(parse('status=partially_refunded'));
    expect(where).toBe('WHERE (refunded_cents > 0 AND refunded_cents < amount_total_cents)');
  });

  it('does not count a zero-total order as fully refunded', () => {
    const { where } = orderFilterClause(parse('status=refunded'));
    // Without the > 0 guard, a $0 order satisfies refunded >= total.
    expect(where).toContain('refunded_cents > 0');
  });

  it('combines filters with AND', () => {
    const { where, params } = orderFilterClause(parse('status=paid&fulfillment=unfulfilled'));
    expect(where).toBe("WHERE (status = 'paid' AND refunded_cents = 0) AND fulfillment_status = ?");
    expect(params).toEqual(['unfulfilled']);
  });

  it('round-trips through query params', () => {
    const f = parse('status=paid&method=demo&review=1');
    expect(orderFilterParams(f)).toEqual({
      status: 'paid',
      fulfillment: undefined,
      method: 'demo',
      review: '1',
      search: undefined,
      from: undefined,
      to: undefined,
    });
  });
});

describe('search + date range', () => {
  it('searches email or tracking number with LIKE wildcards escaped', () => {
    const f = parse('search=50%25_off');
    expect(f.search).toBe('50%_off');
    const { where, params } = orderFilterClause(f);
    expect(where).toContain('email LIKE ?');
    expect(where).toContain('tracking_number LIKE ?');
    expect(params).toEqual(['%50\\%\\_off%', '%50\\%\\_off%']);
    expect(hasOrderFilters(f)).toBe(true);
    expect(orderFilterParams(f).search).toBe('50%_off');
  });

  it('converts store-zone calendar days to UTC bounds, end inclusive', () => {
    // Asia/Shanghai is UTC+8: 2026-01-01 local starts 2025-12-31 16:00 UTC,
    // and the inclusive end runs to 2026-01-31 16:00 UTC (exclusive).
    const { where, params } = orderFilterClause(
      parse('from=2026-01-01&to=2026-01-31'),
      'Asia/Shanghai',
    );
    expect(where).toBe('WHERE created_at >= ? AND created_at < ?');
    expect(params).toEqual(['2025-12-31 16:00:00', '2026-01-31 16:00:00']);
  });

  it('handles a DST zone', () => {
    // America/New_York springs forward 2026-03-08; that local day is 23h.
    const { params } = orderFilterClause(parse('from=2026-03-08&to=2026-03-08'), 'America/New_York');
    expect(params).toEqual(['2026-03-08 05:00:00', '2026-03-09 04:00:00']);
  });

  it('rejects malformed and reversed ranges without filtering', () => {
    expect(parse('from=2026-02-30').dateError).toBe('invalid');
    expect(parse('to=01/31/2026').dateError).toBe('invalid');
    const reversed = parse('from=2026-02-01&to=2026-01-01');
    expect(reversed.dateError).toBe('range');
    expect(orderFilterClause(reversed)).toEqual({ where: '', params: [] });
  });
});
