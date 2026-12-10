import { describe, it, expect } from 'vitest';
import { customerToCsvRow, encodeCustomersCsv } from './customers';
import { parseCsv } from './csv';
import { CUSTOMER_CSV_HEADERS } from './types';
import type { CustomerRow } from './db';

function makeCustomer(overrides: Partial<CustomerRow> = {}): CustomerRow {
  return {
    id: 1,
    public_id: 'cus_1',
    email: 'ada@example.com',
    first_name: null,
    last_name: null,
    phone: null,
    country_code: null,
    province_code: null,
    city: null,
    address1: null,
    address2: null,
    zip: null,
    company: null,
    tags: null,
    note: null,
    accepts_email_marketing: null,
    email_marketing_opted_at: null,
    accepts_sms_marketing: null,
    sms_marketing_opted_at: null,
    created_at: '2026-01-01 00:00:00',
    updated_at: '2026-01-01 00:00:00',
    ...overrides,
  };
}

/** Index of a column by header name, so the assertions survive a reorder. */
const col = (header: string): number => (CUSTOMER_CSV_HEADERS as readonly string[]).indexOf(header);

describe('customerToCsvRow', () => {
  it('produces one cell per header, with Email in the Email column', () => {
    const row = customerToCsvRow(makeCustomer({ email: 'ada@example.com' }));

    expect(row).toHaveLength(CUSTOMER_CSV_HEADERS.length);
    // Email is Shopify's required key: in the wrong column the import fails.
    expect(col('Email')).toBe(2);
    expect(row[col('Email')]).toBe('ada@example.com');
  });

  it('writes Total Spent in major units', () => {
    const row = customerToCsvRow(
      makeCustomer({ total_spent_cents: 1999, total_orders: 2 }),
      'USD',
    );
    expect(row[col('Total Spent')]).toBe('19.99');
    expect(row[col('Total Orders')]).toBe('2');
  });

  it('respects a zero-decimal currency instead of dividing by 100', () => {
    const row = customerToCsvRow(makeCustomer({ total_spent_cents: 1000 }), 'JPY');
    // A hardcoded /100 would export ¥10 for a ¥1000 customer.
    expect(row[col('Total Spent')]).toBe('1000');
  });

  it('leaves the order aggregates empty (not "0") when the customer has no orders', () => {
    const row = customerToCsvRow(
      makeCustomer({ total_orders: null, total_spent_cents: null }),
      'USD',
    );
    // NULL means "no orders"; writing 0 would claim a customer who spent nothing.
    expect(row[col('Total Spent')]).toBe('');
    expect(row[col('Total Orders')]).toBe('');
  });

  it('passes through explicit yes/no marketing consent', () => {
    const yes = customerToCsvRow(
      makeCustomer({ accepts_email_marketing: 'yes', accepts_sms_marketing: 'yes' }),
    );
    expect(yes[col('Accepts Email Marketing')]).toBe('yes');
    expect(yes[col('Accepts SMS Marketing')]).toBe('yes');

    const no = customerToCsvRow(
      makeCustomer({ accepts_email_marketing: 'no', accepts_sms_marketing: 'no' }),
    );
    expect(no[col('Accepts Email Marketing')]).toBe('no');
    expect(no[col('Accepts SMS Marketing')]).toBe('no');
  });

  it('blanks any other consent value, since Shopify reads blank as "no consent"', () => {
    for (const value of [null, '', 'true', 'TRUE', 'YES', '1']) {
      const row = customerToCsvRow(makeCustomer({ accepts_email_marketing: value }));
      expect(row[col('Accepts Email Marketing')]).toBe('');
    }
  });

  it('copies the phone number into both phone columns', () => {
    const row = customerToCsvRow(makeCustomer({ phone: '+14155550123' }));
    expect(row[col('Default Address Phone')]).toBe('+14155550123');
    expect(row[col('Phone')]).toBe('+14155550123');
  });
});

describe('encodeCustomersCsv', () => {
  const firstRow = (customers: CustomerRow | CustomerRow[], currency = 'USD'): string[] => {
    const list = Array.isArray(customers) ? customers : [customers];
    const { header, rows } = parseCsv(encodeCustomersCsv(list, currency));
    expect(header).toEqual([...CUSTOMER_CSV_HEADERS]);
    for (const row of rows) expect(row).toHaveLength(CUSTOMER_CSV_HEADERS.length);
    return rows[0]!;
  };

  it('starts with a UTF-8 BOM so Excel opens the file correctly', () => {
    const text = encodeCustomersCsv([makeCustomer()]);
    expect(text.charCodeAt(0)).toBe(0xfeff);
  });

  it('guards a Note or Tags value that would run as a formula', () => {
    const row = firstRow(
      makeCustomer({
        note: '=HYPERLINK("http://evil.test","click")',
        tags: '@vip',
      }),
    );
    // Merchants paste into these free-text fields, so a leading quote is the
    // difference between text and an executed formula on open.
    expect(row[col('Note')]).toBe("'=HYPERLINK(\"http://evil.test\",\"click\")");
    expect(row[col('Tags')]).toBe("'@vip");
  });

  it('guards a value beginning with + in a free-text column', () => {
    expect(firstRow(makeCustomer({ tags: '+early-adopter' }))[col('Tags')]).toBe("'+early-adopter");
  });

  it('does not guard the phone columns: +1… is real data, not a formula', () => {
    const row = firstRow(makeCustomer({ phone: '+14155550123' }));
    // A `'` prefix would show up as a literal character in the imported profile.
    expect(row[col('Phone')]).toBe('+14155550123');
    expect(row[col('Default Address Phone')]).toBe('+14155550123');
  });

  it('does not guard the export-only totals columns', () => {
    const row = firstRow(makeCustomer({ total_spent_cents: 1999, total_orders: 1 }), 'USD');
    expect(row[col('Total Spent')]).toBe('19.99');
    expect(row[col('Total Orders')]).toBe('1');
  });
});
