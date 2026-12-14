import { describe, it, expect } from 'vitest';
import { encodeOrdersJsonl, orderToJsonlLine } from './orders';
import type { ExportedOrderLine } from './orders';
import type { OrderSnapshot } from './db';

// ── Fixtures ────────────────────────────────────────────────────────────────
// A factory over the real OrderSnapshot type, so a case states only the field
// the JSONL contract is about.

function makeOrder(over: Partial<OrderSnapshot> = {}): OrderSnapshot {
  return {
    id: 1,
    public_id: 'ord_1',
    email: 'ada@example.com',
    amount_total_cents: 2400,
    shipping_cents: 500,
    shipping_label: 'Standard',
    shipping_weight_grams: 250,
    delivery_method: 'ship',
    discount_cents: 0,
    tax_cents: 0,
    currency: 'USD',
    status: 'paid',
    payment_method: 'stripe',
    provider_payment_id: 'pi_1',
    refunded_cents: 0,
    fulfillment_status: 'fulfilled',
    tracking_carrier: 'DHL',
    tracking_number: 'TRACK-1',
    fulfilled_at: '2025-02-02T00:00:00Z',
    ship_address: JSON.stringify({
      name: 'Ada Lovelace',
      address1: '1 Analytical Way',
      city: 'Springfield',
      country: 'US',
      zip: '12345',
    }),
    created_at: '2025-02-01T00:00:00Z',
    note: null,
    items: [
      {
        name: 'Blue Shirt',
        price_cents: 1900,
        quantity: 1,
        sku: 'SKU-1',
        variant_id: 7,
        product_id: 3,
        note: null,
      },
    ],
    refunds: [],
    ...over,
  };
}

/** Parse a line back — the export's whole point is that it round-trips. */
const parseLine = (order: OrderSnapshot): ExportedOrderLine =>
  JSON.parse(orderToJsonlLine(order)) as ExportedOrderLine;

// ── Line shape ──────────────────────────────────────────────────────────────

describe('orderToJsonlLine', () => {

  it('carries the billable shipping weight (it was silently dropped)', () => {
    const line = JSON.parse(orderToJsonlLine(makeOrder({ shipping_weight_grams: 480 })));
    expect(line.shipping_weight_grams).toBe(480);
  });
  it('emits one JSON object carrying the order identity and amounts', () => {
    const line = orderToJsonlLine(makeOrder());
    expect(JSON.parse(line)).toMatchObject({
      order_id: 1,
      order_public_id: 'ord_1',
      email: 'ada@example.com',
      currency: 'USD',
      amount_total_cents: 2400,
      shipping_cents: 500,
      discount_cents: 0,
      tax_cents: 0,
      status: 'paid',
    });
  });

  it('keeps amounts in integer minor units — no rounding or unit conversion', () => {
    // A JPY order: minor unit == major unit, so any /100 style conversion here
    // would silently divide the migrated order by 100.
    const jpy = parseLine(
      makeOrder({ currency: 'JPY', amount_total_cents: 1000, shipping_cents: 0 }),
    );
    expect(jpy.amount_total_cents).toBe(1000);
    expect(Number.isInteger(jpy.amount_total_cents)).toBe(true);
    expect(Number.isInteger(jpy.items[0].price_cents)).toBe(true);
  });

  it('carries items and refunds through with their fields', () => {
    const order = makeOrder({
      refunded_cents: 1900,
      refunds: [
        { amount_cents: 1900, status: 'succeeded', reason: 'returned', created_at: '2025-02-03T00:00:00Z' },
      ],
    });
    const parsed = parseLine(order);
    expect(parsed.items).toEqual([
      {
        name: 'Blue Shirt',
        sku: 'SKU-1',
        quantity: 1,
        price_cents: 1900,
        product_id: 3,
        variant_id: 7,
        note: null,
      },
    ]);
    expect(parsed.refunds).toEqual([
      { amount_cents: 1900, status: 'succeeded', reason: 'returned', created_at: '2025-02-03T00:00:00Z' },
    ]);
  });

  it('never splits a line, even when a field contains a newline', () => {
    const line = orderToJsonlLine(
      makeOrder({
        refunds: [
          {
            amount_cents: 100,
            status: 'succeeded',
            reason: 'line one\nline two',
            created_at: '2025-02-03T00:00:00Z',
          },
        ],
      }),
    );
    expect(line).not.toContain('\n');
    expect(JSON.parse(line).refunds[0].reason).toBe('line one\nline two');
  });
});

// ── ship_address ────────────────────────────────────────────────────────────

describe('orderToJsonlLine — ship_address', () => {
  it('parses the stored JSON string into an object', () => {
    // The row stores a JSON string; the Shopify Order API needs the object.
    expect(parseLine(makeOrder()).ship_address).toMatchObject({
      name: 'Ada Lovelace',
      city: 'Springfield',
      country: 'US',
    });
  });

  it('exports null for an order with no address', () => {
    expect(parseLine(makeOrder({ ship_address: null })).ship_address).toBeNull();
  });

  it('survives a corrupt address instead of aborting the whole export', () => {
    let parsed: ExportedOrderLine | undefined;
    expect(() => {
      parsed = parseLine(makeOrder({ ship_address: '{oops' }));
    }).not.toThrow();
    // safeParse() returns the raw string when it cannot parse (never null), so
    // one bad row degrades to a string rather than sinking the export.
    expect(parsed?.ship_address).toBe('{oops');
  });
});

// ── Migration notes ─────────────────────────────────────────────────────────

describe('orderToJsonlLine — api_migration notes', () => {
  it('names the Admin GraphQL orderCreate mutation on every line', () => {
    for (const order of [makeOrder(), makeOrder({ id: 2, public_id: 'ord_2', refunded_cents: 100 })]) {
      const { api_migration } = parseLine(order);
      expect(api_migration.target).toBe('shopify-admin-graphql');
      expect(api_migration.mutation).toContain('orderCreate');
      expect(api_migration.line.note.length).toBeGreaterThan(0);
    }
  });

  it('says on every line that the CLI does not create the order yet', () => {
    // The note used to read as a promise — "orders are created with the Order
    // API as already-fulfilled" — for an import the CLI does not perform.
    const { api_migration } = parseLine(makeOrder());
    expect(api_migration.mutation).toContain('NOT run by tools/shopify-migrate yet');
    expect(api_migration.line.note).toContain('does not create historical orders yet');
    expect(api_migration.line.note).not.toMatch(/already-fulfilled/);
  });
});

// ── encodeOrdersJsonl ───────────────────────────────────────────────────────

describe('encodeOrdersJsonl', () => {
  it('writes one parseable line per order, newline-terminated', () => {
    const jsonl = encodeOrdersJsonl([makeOrder(), makeOrder({ id: 2, public_id: 'ord_2' })]);
    const lines = jsonl.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(jsonl.endsWith('\n')).toBe(true);
    for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
  });

  it('returns an empty string for no orders (not a blank line)', () => {
    expect(encodeOrdersJsonl([])).toBe('');
  });
});
