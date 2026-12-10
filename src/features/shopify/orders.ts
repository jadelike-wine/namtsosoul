import type { OrderSnapshot } from './db';

/**
 * Historical orders → `orders.jsonl` (one JSON object per line).
 *
 * This is an INTERMEDIATE format, not a Shopify import file: Shopify has no
 * bulk CSV import for orders — historical orders move through the Order API
 * (see docs/shopify-migration.md → "API migration", and the CLI in
 * tools/shopify-migrate). Every line therefore carries BOTH the source data
 * and the API mapping notes needed to rebuild it on the target store.
 *
 * Amounts stay in integer minor units (the store's convention) plus a
 * `currency` field, so no precision is lost in either direction.
 */

export interface ExportedOrderLine {
  order_id: number;
  /** Public, customer-facing order reference (ord_… or legacy hex/uuid). */
  order_public_id: string | null;
  email: string | null;
  currency: string;
  /** Integer minor units. */
  amount_total_cents: number;
  shipping_cents: number;
  shipping_label: string | null;
  /** Billable shipping weight in grams (NULL = unknown). */
  shipping_weight_grams: number | null;
  delivery_method: string | null;
  discount_cents: number;
  tax_cents: number;
  /** Payment status: 'paid' | 'refunded' | … (minshop stores paid-only orders). */
  status: string;
  payment_method: string | null;
  /** Provider charge reference (Stripe PaymentIntent, LN payment hash, …). */
  provider_payment_id: string | null;
  /** Absolute cumulative refunded total in minor units. */
  refunded_cents: number;
  fulfillment_status: string;
  tracking_carrier: string | null;
  tracking_number: string | null;
  fulfilled_at: string | null;
  ship_address: unknown | null;
  created_at: string;
  items: Array<{
    name: string;
    sku: string | null;
    quantity: number;
    /** Unit price, integer minor units. */
    price_cents: number;
    product_id: number | null;
    variant_id: number | null;
  }>;
  refunds: Array<{
    amount_cents: number;
    status: string;
    reason: string | null;
    created_at: string;
  }>;
  /** API-migration notes (see README.md in the export package). */
  api_migration: {
    target: 'shopify-admin-graphql';
    mutation: string;
    line: { note: string };
  };
}

export function orderToJsonlLine(o: OrderSnapshot): string {
  const out: ExportedOrderLine = {
    order_id: o.id,
    order_public_id: o.public_id,
    email: o.email,
    currency: o.currency,
    amount_total_cents: o.amount_total_cents,
    shipping_cents: o.shipping_cents,
    shipping_label: o.shipping_label,
    shipping_weight_grams: o.shipping_weight_grams,
    delivery_method: o.delivery_method,
    discount_cents: o.discount_cents,
    tax_cents: o.tax_cents,
    status: o.status,
    payment_method: o.payment_method,
    provider_payment_id: o.provider_payment_id,
    refunded_cents: o.refunded_cents,
    fulfillment_status: o.fulfillment_status,
    tracking_carrier: o.tracking_carrier,
    tracking_number: o.tracking_number,
    fulfilled_at: o.fulfilled_at,
    ship_address: o.ship_address ? safeParse(o.ship_address) : null,
    created_at: o.created_at,
    items: o.items.map((i) => ({
      name: i.name,
      sku: i.sku,
      quantity: i.quantity,
      price_cents: i.price_cents,
      product_id: i.product_id,
      variant_id: i.variant_id,
    })),
    refunds: o.refunds.map((r) => ({
      amount_cents: r.amount_cents,
      status: r.status,
      reason: r.reason,
      created_at: r.created_at,
    })),
    api_migration: {
      target: 'shopify-admin-graphql',
      mutation: 'orderCreate (historical orders — see docs/shopify-migration.md)',
      line: {
        note: 'Historical orders are created with the Order API as already-fulfilled, ' +
          'payment captured, so no live payment, inventory, or notification side ' +
          'effects occur. See docs/shopify-migration.md → Historical orders.',
      },
    },
  };
  return JSON.stringify(out);
}

function safeParse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return json; // a corrupt snapshot still survives the export as-is
  }
}

/** Encode a page of orders as JSONL (one compact JSON object per line). */
export function encodeOrdersJsonl(orders: OrderSnapshot[]): string {
  if (orders.length === 0) return '';
  return orders.map(orderToJsonlLine).join('\n') + '\n';
}
