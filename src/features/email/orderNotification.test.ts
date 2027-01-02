import { describe, expect, it } from 'vitest';
import type { Order } from '../orders/db';
import {
  orderConfirmationEmail,
  orderDateLabel,
  orderNotificationEmail,
  orderShippedEmail,
} from './orderConfirmation';

const order = (overrides: Partial<Order> = {}): Order =>
  ({
    id: 105,
    public_id: 'ord_zdpyy315je',
    provider_session_id: 'demo_session',
    email: 'buyer@example.com',
    amount_total_cents: 100,
    shipping_cents: 0,
    shipping_label: null,
    shipping_weight_grams: null,
    discount_cents: 0,
    tax_cents: 0,
    currency: 'usd',
    status: 'paid',
    payment_method: 'demo',
    provider_payment_id: null,
    provider_refunded_cents: 0,
    external_refunded_cents: 0,
    refund_review_reason: null,
    refund_reviewed_at: null,
    refund_reviewed_by: null,
    refunded_cents: 0,
    fulfillment_status: 'unfulfilled',
    journey_stage: 'preparing',
    tibet_shipped_at: null,
    hangzhou_received_at: null,
    tracking_carrier: null,
    tracking_number: null,
    fulfilled_at: null,
    label_url: null,
    delivery_method: null,
    ship_address: null,
    created_at: '2026-07-28 00:00:00',
    ...overrides,
  });

describe('orderNotificationEmail', () => {
  it('shows the sequential order number and public ID in the owner subject and message', () => {
    const message = orderNotificationEmail(
      order(),
      [],
      'owner@example.com',
      'https://demo.minshop.dev',
      'Minshop',
    );

    // ASCII hyphen: keeps the header out of RFC 2047 encoded-words in raw logs.
    expect(message.subject).toBe('New Minshop order #105 - ord_zdpyy315je');
    for (const body of [message.text, message.html]) {
      expect(body.toLowerCase()).toContain('order #105');
      expect(body).toContain('ord_zdpyy315je');
    }
    expect(message.html).toContain('/admin/orders/ord_zdpyy315je');
  });

});

describe('orderConfirmationEmail completeness', () => {
  const items = [
    {
      name: 'Bracelet <b>',
      quantity: 2,
      price_cents: 5000,
      image_key: 'bracelet.png',
      note: null,
    },
  ] as never[];
  const addressed = order({
    amount_total_cents: 11500,
    shipping_cents: 1500,
    ship_address: JSON.stringify({
      name: 'Ada Lovelace',
      line1: '1 Main St',
      city: 'Springfield',
      state: 'IL',
      postal: '62701',
      country: 'US',
      phone: '+1 212 555 0100',
    }),
  });

  it('shows subtotal, shipping address, and the reply footer in both parts', () => {
    const message = orderConfirmationEmail(
      addressed,
      items,
      'https://shop.example',
      'Minshop',
    );
    for (const body of [message.text, message.html]) {
      expect(body).toContain('Subtotal');
      expect(body).toContain('Ada Lovelace');
      expect(body).toContain('1 Main St');
      // Collected phone is shown with the address, not dropped (audit ⑬).
      expect(body).toContain('Phone: +1 212 555 0100');
      expect(body).toContain('Just reply to this email');
    }
    // Thumbnail alt carries the (escaped) product name, not empty.
    expect(message.html).toContain('alt="Bracelet &lt;b&gt;"');
  });

  it('omits subtotal and ship-to for a plain digital order', () => {
    const message = orderConfirmationEmail(
      order({ amount_total_cents: 10000 }),
      items,
      'https://shop.example',
      'Minshop',
    );
    expect(message.text).not.toContain('Subtotal');
    expect(message.text).not.toContain('Ship to');
  });

  it('receipt carries order date, unit price, and currency code (audit ㉟)', () => {
    const message = orderConfirmationEmail(
      addressed,
      items,
      'https://shop.example',
      'Minshop',
    );
    for (const body of [message.text, message.html]) {
      expect(body).toContain('Order date: July 28, 2026');
      expect(body).toContain('Total (USD)');
    }
    // quantity 2 @ $50.00 reconciles the $100.00 line total in both parts.
    expect(message.text).toContain('× 2 @ $50.00: $100.00');
    expect(message.html).toContain('$50.00 each');
  });

  it('single-quantity lines omit the unit price; malformed dates are not fabricated', () => {
    const single = [
      { name: 'Bracelet', quantity: 1, price_cents: 5000, image_key: null, note: null },
    ] as never[];
    const message = orderConfirmationEmail(
      order({ amount_total_cents: 5000, created_at: 'not-a-date' }),
      single,
      'https://shop.example',
      'Minshop',
    );
    expect(message.text).not.toContain('@ $');
    expect(message.html).not.toContain('each');
    expect(message.text).not.toContain('Order date');
    expect(orderDateLabel('2026-07-28T23:30:00Z')).toBe('July 28, 2026');
    expect(orderDateLabel('garbage')).toBeNull();
  });

  it('owner notification replies to the buyer', () => {
    const message = orderNotificationEmail(
      order(),
      [],
      'owner@example.com',
      'https://shop.example',
      'Minshop',
    );
    expect(message.replyTo).toBe('buyer@example.com');
  });

  it('shipped email repeats the destination address', () => {
    const message = orderShippedEmail(
      order({ ...addressed, tracking_carrier: 'ups', tracking_number: '1Z999' }),
      'Minshop',
    );
    for (const body of [message.text, message.html]) {
      expect(body).toContain('Ada Lovelace');
      expect(body).toContain('1Z999');
    }
  });
});
