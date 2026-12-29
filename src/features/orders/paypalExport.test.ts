import { describe, expect, it } from 'vitest';
import { buildPaypalExportXlsx, paypalExportRow } from './paypalExport.ts';
import { readZipDirectory } from '../shopify/zip.ts';
import type { Order, OrderItem } from './db.ts';

const order = {
  payment_method: 'paypal', provider_payment_id: 'TXN123',
  created_at: '2026-12-01T10:00:00Z', currency: 'usd',
  amount_total_cents: 12345, tracking_carrier: 'DHL', tracking_number: 'TRK1',
  fulfilled_at: '2026-12-03T00:00:00Z',
  ship_address: JSON.stringify({ line1: '1 Main St', city: 'NYC', country: 'us', postal: '10001' }),
} as Order;
const items = [
  { name: 'Flag', quantity: 2 }, { name: 'Bowl', quantity: 1 },
] as OrderItem[];

describe('paypalExportRow', () => {
  it('maps PayPal txn, date, amount, qty, description, logistics, address', () => {
    expect(paypalExportRow(order, items)).toEqual([
      'TXN123', '2026/12/01', 'USD', 123.45, 3, 'Flag,Bowl',
      'DHL', 'TRK1', '2026/12/03', 'US', 'NYC', '1 Main St 10001',
    ]);
  });
  it('non-PayPal orders leave txn blank', () => {
    expect(paypalExportRow({ ...order, payment_method: 'stripe' }, [])[0]).toBe('');
  });
});

describe('buildPaypalExportXlsx', () => {
  it('keeps 5 header rows, data from row 6 col B', () => {
    const xlsx = buildPaypalExportXlsx([paypalExportRow(order, items)]);
    const names = readZipDirectory(xlsx).map((e) => e.name);
    expect(names).toContain('xl/worksheets/sheet1.xml');
    const text = new TextDecoder().decode(xlsx);
    expect(text).toContain('交易信息');
    expect(text).toContain('r="B6"');
    expect(text).toContain('TXN123');
  });
});
