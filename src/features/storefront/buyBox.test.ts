import { describe, expect, it } from 'vitest';
import { buyBoxExpectation, displaySku, paymentMarkLabels } from './buyBox';

describe('paymentMarkLabels', () => {
  it('names real rails and never advertises demo', () => {
    expect(paymentMarkLabels(['stripe', 'paypal', 'demo'], false)).toEqual(['Card', 'PayPal']);
    expect(paymentMarkLabels(['lightning', 'opennode'], true)).toEqual(['闪电网络', '比特币']);
    expect(paymentMarkLabels(['demo'], false)).toEqual([]);
    expect(paymentMarkLabels([], false)).toEqual([]);
  });
});

describe('buyBoxExpectation', () => {
  it('promises the shared free-shipping threshold from config', () => {
    const line = buyBoxExpectation({ shippable: true, freeOverCents: 15000, currency: 'USD', zh: false });
    expect(line).toContain('Free standard shipping on orders $150.00+');
    expect(line).toContain('2–5 business days');
  });

  it('promises no amount when thresholds differ by destination', () => {
    const line = buyBoxExpectation({ shippable: true, freeOverCents: null, currency: 'USD', zh: true });
    expect(line).toContain('运费在结账时计算');
    expect(line).not.toContain('免标准运费');
  });

  it('stays silent for service and digital products', () => {
    expect(buyBoxExpectation({ shippable: false, freeOverCents: 15000, currency: 'USD', zh: false })).toBeNull();
  });
});

describe('displaySku', () => {
  it('prints a SKU only when every option agrees on one', () => {
    expect(displaySku(['ABC-1', ' ABC-1 '])).toBe('ABC-1');
    expect(displaySku(['ABC-1', 'ABC-2'])).toBeNull();
    expect(displaySku([null, undefined, '  '])).toBeNull();
    expect(displaySku([])).toBeNull();
  });
});
