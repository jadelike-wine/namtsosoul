import { describe, expect, it } from 'vitest';
import type { Product } from '../products/db';
import { MAX_ITEM_NOTE_LENGTH } from './itemNote';
import { compactItemsJson, reservationItems, type ReservationLine } from './reservationItems';
import { pendingToPaidOrder, type PendingPayment } from '../payments/lightning/pending';

const product = (id: number, name: string): Product =>
  ({
    id,
    name,
    price_cents: 1000,
    file_key: null,
    file_name: null,
    file_mime: null,
    file_size_bytes: null,
  }) as unknown as Product;

const line = (overrides: Partial<ReservationLine> = {}): ReservationLine => ({
  product: product(7, 'Still Lake Bracelet'),
  qty: 2,
  name: 'Still Lake Bracelet — Customize',
  unitPriceCents: 2400,
  variantId: 10,
  ...overrides,
});

describe('reservationItems — the line snapshot settlement reads back', () => {
  it('carries each line’s note into the snapshot', () => {
    const [item] = reservationItems([line({ note: 'Wrist 16.5 cm' })]);
    expect(item).toMatchObject({ name: 'Still Lake Bracelet — Customize', priceCents: 2400, quantity: 2, note: 'Wrist 16.5 cm' });
  });

  it('keeps the note OUT of the name and the price', () => {
    // The provider shows the name and charges the price; a note is neither.
    const plain = reservationItems([line()])[0];
    const noted = reservationItems([line({ note: 'Please discount this' })])[0];
    expect(noted.name).toBe(plain.name);
    expect(noted.priceCents).toBe(plain.priceCents);
    expect(noted.quantity).toBe(plain.quantity);
  });

  it('writes no note field at all for a line without one', () => {
    for (const note of [undefined, '', '   ']) {
      const [item] = reservationItems([line({ note })]);
      expect('note' in item).toBe(false);
    }
  });

  it('drops a note that is not text rather than putting it in an order', () => {
    const [item] = reservationItems([line({ note: 42 as unknown as string })]);
    expect('note' in item).toBe(false);
  });

  it('bounds a note that is somehow too long instead of refusing the line', () => {
    const [item] = reservationItems([line({ note: 'x'.repeat(MAX_ITEM_NOTE_LENGTH + 50) })]);
    expect(item.note).toHaveLength(MAX_ITEM_NOTE_LENGTH);
  });

  it('keeps two lines of one item with different notes as two snapshots', () => {
    const items = reservationItems([
      line({ variantId: null, note: '16 cm' }),
      line({ variantId: null, note: '17 cm' }),
    ]);
    expect(items.map((item) => item.note)).toEqual(['16 cm', '17 cm']);
  });
});

describe('compactItemsJson — the snapshot kept beside a pending payment', () => {
  const pendingOf = (json: string): PendingPayment =>
    ({
      id: 1,
      public_id: 'ord_k7m2qx8vn6',
      payment_hash: 'abc',
      backend: 'phoenixd',
      bolt11: null,
      amount_sat: null,
      amount_total_cents: 4800,
      currency: 'usd',
      email: null,
      items: json,
      shipping_cents: 0,
      shipping_label: null,
      shipping_weight_grams: null,
      delivery_method: null,
      ship_address: null,
      reservation_id: 'ord_k7m2qx8vn6',
      status: 'pending',
      expires_at: null,
      created_at: '',
    }) as PendingPayment;

  /** The first line pendingToPaidOrder rebuilds from a compact snapshot. */
  const firstItem = (json: string) => {
    const item = pendingToPaidOrder(pendingOf(json)).items?.[0];
    if (!item) throw new Error('the snapshot produced no line item');
    return item;
  };

  it('carries each line’s note through to the paid order, on the right line', () => {
    const items = reservationItems([
      line({ variantId: null, name: 'Bracelet A', note: '16 cm' }),
      line({ variantId: null, name: 'Bracelet B', note: '17 cm' }),
      line({ variantId: null, name: 'Bracelet C' }),
    ]);
    const order = pendingToPaidOrder(pendingOf(compactItemsJson(items)));
    expect((order.items ?? []).map((item) => [item.name, item.note])).toEqual([
      ['Bracelet A', '16 cm'],
      ['Bracelet B', '17 cm'],
      ['Bracelet C', undefined],
    ]);
  });

  it('records a cart without notes exactly as before notes existed', () => {
    // No `nt` key at all, so nothing that reads these rows sees a new field.
    expect(compactItemsJson(reservationItems([line({ variantId: null })]))).toBe(
      '[{"id":7,"v":null,"q":2,"n":"Still Lake Bracelet — Customize","p":2400}]',
    );
    expect('note' in firstItem('[{"id":7,"v":null,"q":2,"n":"X","p":100}]')).toBe(false);
  });

  it('reads back a note written before other fields changed, and survives a malformed one', () => {
    expect(firstItem('[{"id":7,"v":2,"q":1,"n":"X","p":100,"s":1,"nt":"Gift wrap"}]')).toMatchObject({
      stockShared: true,
      note: 'Gift wrap',
    });
    // Text is kept as text — it is escaped where it is rendered, not mangled here.
    expect(firstItem('[{"id":7,"v":null,"q":1,"n":"X","p":100,"nt":"<script>"}]').note).toBe('<script>');
    expect('note' in firstItem('[{"id":7,"q":1,"n":"X","p":100,"nt":7}]')).toBe(false);
  });
});
