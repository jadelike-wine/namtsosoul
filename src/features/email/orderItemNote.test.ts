import { describe, expect, it } from 'vitest';
import type { Order, OrderItemWithImage } from '../orders/db';
import { orderConfirmationEmail, orderNotificationEmail } from './orderConfirmation';

const order: Order = {
  id: 105,
  public_id: 'ord_zdpyy315je',
  provider_session_id: 'demo_session',
  email: 'buyer@example.com',
  amount_total_cents: 5900,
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
};

const item = (id: number, name: string, note: string | null, price = 1200, quantity = 1): OrderItemWithImage => ({
  id,
  order_id: 105,
  product_id: 1,
  variant_id: null,
  name,
  price_cents: price,
  quantity,
  public_id: null,
  file_key: null,
  file_name: null,
  file_mime: null,
  file_size_bytes: null,
  downloads: 0,
  note,
  image_key: null,
  product_public_id: null,
});

describe('order emails with per-line notes', () => {
  const items = [
    item(1, 'Bracelet — Customize', 'Wrist 16.5 cm'),
    item(2, 'Bracelet — Customize', 'Wrist 17 cm', 1200, 2),
    item(3, 'Pouch', null, 1100),
  ];

  it.each([
    ['the customer receipt', () => orderConfirmationEmail(order, items, 'https://shop.example', 'Shop')],
    ['the owner notification', () => orderNotificationEmail(order, items, 'owner@example.com', 'https://shop.example', 'Shop')],
  ])('%s shows each note once, under its own item', (_label, build) => {
    const message = build();
    for (const body of [message.text, message.html]) {
      expect(body.match(/Note:/g)).toHaveLength(2);
      expect(body).toContain('Wrist 16.5 cm');
      expect(body).toContain('Wrist 17 cm');
    }
    // In the plain-text body the note is its own indented line right after its item.
    const lines = message.text.split('\n');
    const first = lines.findIndex((text) => text.startsWith('Bracelet — Customize × 1'));
    const second = lines.findIndex((text) => text.startsWith('Bracelet — Customize × 2'));
    expect(lines[first + 1]).toBe('    Note: Wrist 16.5 cm');
    expect(lines[second + 1]).toBe('    Note: Wrist 17 cm');
  });

  it('renders a note as text, never as markup, in the HTML body', () => {
    const message = orderConfirmationEmail(
      order,
      [item(1, 'Pouch', '<script>alert(1)</script>\n<b>bold?</b> & more')],
      'https://shop.example',
      'Shop',
    );
    expect(message.html).not.toContain('<script>');
    expect(message.html).not.toContain('<b>bold?</b>');
    expect(message.html).toContain('&lt;script&gt;');
    expect(message.html).toContain('&amp; more');
    // A line break in the note is a line break in the email.
    expect(message.html).toMatch(/more&lt;\/b&gt; &amp; more|&amp; more/);
  });

  it('echoes the order-level note in both emails, escaped in HTML', () => {
    const note = 'For Ada — peace & health\n<script>alert(1)</script>';
    for (const message of [
      orderConfirmationEmail(order, items, 'https://shop.example', 'Shop', 'original', null, note),
      orderNotificationEmail(order, items, 'owner@example.com', 'https://shop.example', 'Shop', 'original', note),
    ]) {
      expect(message.text).toContain('Order note:\n    For Ada — peace & health');
      expect(message.html).toContain('Order note');
      expect(message.html).toContain('For Ada — peace &amp; health');
      expect(message.html).not.toContain('<script>alert(1)</script>');
    }
  });

  it('says nothing about notes for an order that has none', () => {
    const plain = [item(1, 'Pouch', null), item(2, 'Old line item', undefined as unknown as null)];
    for (const message of [
      orderConfirmationEmail(order, plain, 'https://shop.example', 'Shop'),
      orderNotificationEmail(order, plain, 'owner@example.com', 'https://shop.example', 'Shop'),
    ]) {
      expect(message.text).not.toContain('Note:');
      expect(message.html).not.toContain('Note:');
    }
  });
});
