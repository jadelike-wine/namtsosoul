import type { D1Database } from '@cloudflare/workers-types';
import {
  visibleStockChanged,
  type StockTransitionPurger,
} from '../products/stock.ts';
import { generatePublicId } from '../ids/publicId.ts';
import { settleItemNote } from './itemNote.ts';
import { FULFILLABLE_ORDER_SQL } from './fulfillment.ts';
import { PAID_REAL_ORDER, SAME_CURRENCY_ORDER } from './caliber.ts';

export { NON_DEMO_ORDER, PAID_REAL_ORDER } from './caliber.ts';

export interface ShippingAddress {
  phone?: string;
  name: string | null;
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  postal: string | null;
  country: string | null;
}

export interface Order {
  id: number;
  public_id: string | null;
  provider_session_id: string | null;
  email: string | null;
  amount_total_cents: number;
  shipping_cents: number;
  shipping_label: string | null;
  shipping_weight_grams: number | null;
  discount_cents: number;
  tax_cents: number;
  currency: string;
  status: string; // payment status (e.g. 'paid' | 'refunded')
  payment_method: string | null; // 'stripe' | 'lightning' | 'opennode' | 'demo'
  provider_payment_id: string | null; // Stripe PaymentIntent (NULL = pre-0025 order)
  provider_refunded_cents: number; // absolute total confirmed by the provider
  external_refunded_cents: number; // additive total recorded by hand
  refund_review_reason: string | null; // active review = reason set, reviewed_at NULL
  refund_reviewed_at: string | null;
  refund_reviewed_by: string | null;
  refunded_cents: number; // total refunded (0 = none; = amount_total_cents when fully refunded)
  fulfillment_status: string; // 'unfulfilled' | 'fulfilled'
  /** Two-stage journey leg 1: 'preparing' | 'tibet_shipped' | 'hangzhou_received'. */
  journey_stage: string;
  tibet_shipped_at: string | null;
  hangzhou_received_at: string | null;
  tracking_carrier: string | null;
  tracking_number: string | null;
  fulfilled_at: string | null;
  /** Purchased label PDF (Shippo), or null for manual fulfillment. */
  label_url: string | null;
  /** 'pickup' | 'shipping' | NULL (pre-0035 or no shipping). Unknown = shipping. */
  delivery_method: string | null;
  ship_address: string | null; // JSON snapshot (ShippingAddress) or null
  created_at: string;
}

export interface OrderItemInput {
  productId: number | null;
  variantId?: number | null; // which variant sold (stock target); null = no variant
  sizeVariantId?: number | null; // independent size on a styled product
  /** The stock target selected when checkout began. */
  stockShared?: boolean;
  name: string;
  priceCents: number;
  quantity: number;
  publicId?: string;
  fileKey?: string | null;
  fileName?: string | null;
  fileMime?: string | null;
  fileSizeBytes?: number | null;
  /**
   * The buyer's note for this one line (custom request, gift message…). Plain
   * text that changes nothing about the charge; absent = none. Distinct from
   * the order-level note in checkout_notes.
   */
  note?: string;
}

/** A persisted order_items row. */
export interface OrderItem {
  id: number;
  order_id: number;
  product_id: number | null;
  variant_id: number | null;
  size_variant_id?: number | null;
  name: string;
  price_cents: number;
  quantity: number;
  public_id: string | null;
  file_key: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size_bytes: number | null;
  downloads: number;
  /** The buyer's note for this line (see OrderItemInput.note); null = none. */
  note: string | null;
}

export interface InventoryException {
  public_id: string;
  order_id: number;
  order_public_id: string;
  product_id: number;
  variant_id: number | null;
  requested_qty: number;
  consumed_qty: number;
  shortfall_qty: number;
  created_at: string;
  resolved_at: string | null;
}

export async function countUnresolvedInventoryExceptions(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM order_inventory_exceptions WHERE resolved_at IS NULL')
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function listOrderInventoryExceptions(
  db: D1Database,
  orderId: number,
): Promise<InventoryException[]> {
  const { results } = await db
    .prepare(
      `SELECT e.*, o.public_id AS order_public_id
       FROM order_inventory_exceptions e
       JOIN orders o ON o.id = e.order_id
       WHERE e.order_id = ?
       ORDER BY e.created_at DESC`,
    )
    .bind(orderId)
    .all<InventoryException>();
  return results ?? [];
}

export async function listUnresolvedInventoryExceptions(
  db: D1Database,
  limit = 50,
): Promise<InventoryException[]> {
  const { results } = await db
    .prepare(
      `SELECT e.*, o.public_id AS order_public_id
       FROM order_inventory_exceptions e
       JOIN orders o ON o.id = e.order_id
       WHERE e.resolved_at IS NULL
       ORDER BY e.created_at DESC LIMIT ?`,
    )
    .bind(limit)
    .all<InventoryException>();
  return results ?? [];
}

export async function resolveInventoryException(
  db: D1Database,
  orderId: number,
  publicId: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE order_inventory_exceptions
       SET resolved_at = datetime('now')
       WHERE order_id = ? AND public_id = ? AND resolved_at IS NULL`,
    )
    .bind(orderId, publicId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

/** A paid order to persist, in provider-agnostic terms. */
export interface PaidOrderInput {
  providerSessionId: string;
  /** The order's `ord_` public ID (claimed at checkout, carried in provider metadata). */
  publicId: string;
  /** Inventory reservation already holding this order's stock. */
  reservationId?: string;
  reservationStatus?: 'active' | 'payment_pending' | 'expired' | 'failed';
  email: string | null;
  amountTotalCents: number;
  shippingCents?: number;
  /** The service the shopper actually chose, and the weight it was priced at.
   *  Snapshotted so later catalog or rate edits cannot rewrite history. */
  shippingLabel?: string | null;
  shippingWeightGrams?: number | null;
  deliveryMethod?: 'pickup' | 'shipping' | 'unknown' | null;
  discountCents?: number;
  taxCents?: number;
  shippingAddress?: ShippingAddress | null;
  currency: string;
  /** Which rail settled it ('stripe' | 'lightning' | 'opennode'). */
  paymentMethod?: string;
  /**
   * Provider payment id (Stripe PaymentIntent). Stored at settlement because
   * refund events identify the charge and its payment, not the checkout
   * session — so without this a charge.refunded can't find its order.
   */
  providerPaymentId?: string | null;
  items?: OrderItemInput[];
  /**
   * pending_payments row to mark settled in the same batch as the order insert
   * (saves the separate markPendingSettled round trip — meaningful when the D1
   * primary is far away). Guarded on this invocation's settlement-token claim,
   * so a payment is never marked settled unless ITS order row actually landed.
   */
  settlePaymentHash?: string | null;
  suppressNotifications?: boolean;
}

/**
 * A prebuilt WHERE clause and its bound values, from features/orders/filter.ts.
 * Pass the SAME value to listOrders and countOrders — filtering the list but
 * not the count makes the pager offer pages that don't exist.
 */
export interface OrderFilter {
  where: string;
  params: string[];
}
const EMPTY_FILTER: OrderFilter = { where: '', params: [] };

/** Recent orders for the admin view, newest first. */
export async function listOrders(
  db: D1Database,
  limit = 50,
  orderBy = 'created_at DESC',
  offset = 0,
  filter: OrderFilter = EMPTY_FILTER,
): Promise<Order[]> {
  const { results } = await db
    .prepare(`SELECT * FROM orders ${filter.where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
    .bind(...filter.params, limit, offset)
    .all<Order>();
  return results ?? [];
}

/** Total settled orders, for admin/MCP pagination. */
export async function countOrders(
  db: D1Database,
  filter: OrderFilter = EMPTY_FILTER,
): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM orders ${filter.where}`)
    .bind(...filter.params)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** A customer's own orders (for the /account page), newest first. */
export async function listOrdersByEmail(
  db: D1Database,
  email: string,
  limit = 20,
  offset = 0,
): Promise<Order[]> {
  const { results } = await db
    .prepare('SELECT * FROM orders WHERE email = ? COLLATE NOCASE ORDER BY created_at DESC LIMIT ? OFFSET ?')
    .bind(email, limit, offset)
    .all<Order>();
  return results ?? [];
}

/** Total orders belonging to one normalized customer email. */
export async function countOrdersByEmail(db: D1Database, email: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM orders WHERE email = ? COLLATE NOCASE')
    .bind(email)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export interface DailyTotal {
  day: string; // YYYY-MM-DD in the requested time zone
  orders: number;
  total_cents: number;
}

// Reporting caliber lives in ./caliber.ts: PAID_REAL_ORDER (paid + non-demo)
// is the single predicate every aggregate below routes through, so unpaid or
// demo rows can never inflate one surface while another excludes them.

/** Calendar day (YYYY-MM-DD) of an instant in an IANA time zone. */
function dayKeyInZone(ms: number, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD; parts are reassembled explicitly so a locale
  // data change can never silently reorder the key.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Parse a stored created_at ('YYYY-MM-DD HH:MM:SS' UTC, or ISO) to epoch ms. */
function createdAtMs(createdAt: string): number {
  const iso = createdAt.includes('T') ? createdAt : `${createdAt.replace(' ', 'T')}Z`;
  return Date.parse(iso);
}

/**
 * Bucket per-order rows into the last `days` calendar days of `timeZone`,
 * zero-filled. Pure so the zone-boundary behavior is unit-tested; the SQL
 * side only fetches a slightly wider UTC window.
 */
export function bucketDailyTotals(
  rows: Array<{ created_at: string; net_cents: number }>,
  days: number,
  timeZone: string,
  nowMs: number,
): DailyTotal[] {
  const out: DailyTotal[] = [];
  const byDay = new Map<string, DailyTotal>();
  for (let i = days - 1; i >= 0; i--) {
    const day = dayKeyInZone(nowMs - i * 86_400_000, timeZone);
    if (!byDay.has(day)) {
      const entry = { day, orders: 0, total_cents: 0 };
      byDay.set(day, entry);
      out.push(entry);
    }
  }
  for (const row of rows) {
    const entry = byDay.get(dayKeyInZone(createdAtMs(row.created_at), timeZone));
    if (!entry) continue;
    entry.orders += 1;
    entry.total_cents += row.net_cents;
  }
  return out;
}

/**
 * Order count + NET revenue per day for the last `days` days, cut on calendar
 * days in `timeZone` (the store zone, matching the admin order list) rather
 * than UTC. Paid, non-demo orders only (PAID_REAL_ORDER). Net = total minus
 * any refunds, so a refunded order stops inflating the day it was placed.
 */
export async function dailyOrderTotals(
  db: D1Database,
  days: number,
  timeZone = 'UTC',
  currency?: string,
): Promise<DailyTotal[]> {
  // One extra day of UTC slack on each side covers any zone offset; rows
  // outside the zoned window are dropped by the bucketer.
  const { results } = await db
    .prepare(
      `SELECT created_at,
              amount_total_cents - refunded_cents AS net_cents
         FROM orders
        WHERE created_at >= datetime('now', ?)
          AND ${PAID_REAL_ORDER}
          AND ${SAME_CURRENCY_ORDER}`,
    )
    .bind(`-${days + 1} days`, currency ?? null, currency ?? null)
    .all<{ created_at: string; net_cents: number }>();
  return bucketDailyTotals(results ?? [], days, timeZone, Date.now());
}

/**
 * Totals for the dashboard: order count + NET revenue (gross minus refunds) +
 * the amount refunded to date, paid non-demo orders only (PAID_REAL_ORDER —
 * the same caliber as customer LTV and product sold counts; demo orders are
 * counted separately in `demo_count` so the exclusion stays visible).
 * Net = SUM(amount_total_cents - refunded_cents). When `currency` is given
 * (the dashboard passes the store currency, audit ⑳/㉛) only orders charged
 * in that currency aggregate — foreign-currency rows are never summed into
 * store-currency totals; demo_count stays a plain row count either way.
 */
export async function orderStats(db: D1Database, currency?: string): Promise<{
  count: number;
  revenue_cents: number;
  refunded_cents: number;
  demo_count: number;
}> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN ${PAID_REAL_ORDER}
                                AND ${SAME_CURRENCY_ORDER}
                                THEN 1 ELSE 0 END), 0) AS count,
              COALESCE(SUM(CASE WHEN ${PAID_REAL_ORDER}
                                AND ${SAME_CURRENCY_ORDER}
                                THEN amount_total_cents - refunded_cents ELSE 0 END), 0)
                AS revenue_cents,
              COALESCE(SUM(CASE WHEN ${PAID_REAL_ORDER}
                                AND ${SAME_CURRENCY_ORDER}
                                THEN refunded_cents ELSE 0 END), 0)
                AS refunded_cents,
              COALESCE(SUM(CASE WHEN payment_method = 'demo' THEN 1 ELSE 0 END), 0)
                AS demo_count
         FROM orders`,
    )
    .bind(currency ?? null, currency ?? null, currency ?? null, currency ?? null, currency ?? null, currency ?? null)
    .first<{
      count: number;
      revenue_cents: number;
      refunded_cents: number;
      demo_count: number;
    }>();
  return {
    count: row?.count ?? 0,
    revenue_cents: row?.revenue_cents ?? 0,
    refunded_cents: row?.refunded_cents ?? 0,
    demo_count: row?.demo_count ?? 0,
  };
}

export interface DashboardTodoCounts {
  /** Paid, non-demo orders still awaiting fulfillment. */
  unfulfilled: number;
  /** Whole days the oldest unfulfilled paid order has waited, or null. */
  oldestUnfulfilledDays: number | null;
  /** Refunds flagged for merchant review and not yet reviewed. */
  refundReview: number;
  /** Order notification emails that exhausted retries ('dead'). */
  deadNotifications: number;
}

/** Action-needed counters for the dashboard todo strip (read-only). */
export async function dashboardTodoCounts(db: D1Database): Promise<DashboardTodoCounts> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM orders
           WHERE fulfillment_status = 'unfulfilled' AND ${PAID_REAL_ORDER})
           AS unfulfilled,
         (SELECT CAST(julianday('now') - julianday(MIN(created_at)) AS INTEGER)
            FROM orders
           WHERE fulfillment_status = 'unfulfilled' AND ${PAID_REAL_ORDER})
           AS oldest_unfulfilled_days,
         (SELECT COUNT(*) FROM orders
           WHERE refund_review_reason IS NOT NULL AND refund_reviewed_at IS NULL)
           AS refund_review,
         (SELECT COUNT(*) FROM order_notifications WHERE state = 'dead')
           AS dead_notifications`,
    )
    .first<{
      unfulfilled: number;
      oldest_unfulfilled_days: number | null;
      refund_review: number;
      dead_notifications: number;
    }>();
  return {
    unfulfilled: row?.unfulfilled ?? 0,
    oldestUnfulfilledDays: row?.oldest_unfulfilled_days ?? null,
    refundReview: row?.refund_review ?? 0,
    deadNotifications: row?.dead_notifications ?? 0,
  };
}

/** Single order by id, or null if missing. */
export async function getOrder(db: D1Database, id: number): Promise<Order | null> {
  return db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<Order>();
}

// Refund writes live in features/refunds/db.ts. They cannot happen here any
// more: refunded_cents is a GENERATED column as of migration 0025, so an UPDATE
// against it fails outright — the aggregate is only ever moved by writing its
// provider_refunded_cents / external_refunded_cents components.

/** Single order by its public token, or null if missing (customer-facing). */
export async function getOrderByPublicId(db: D1Database, publicId: string): Promise<Order | null> {
  return db.prepare('SELECT * FROM orders WHERE public_id = ?').bind(publicId).first<Order>();
}

/** Find an already-settled order by the provider's idempotency/session id. */
export async function getOrderByProviderSessionId(
  db: D1Database,
  providerSessionId: string,
): Promise<Order | null> {
  return db
    .prepare('SELECT * FROM orders WHERE provider_session_id = ?')
    .bind(providerSessionId)
    .first<Order>();
}

/** Mark an order fulfilled (shipped) with tracking details. */
export async function fulfillOrder(
  db: D1Database,
  id: number,
  carrier: string | null,
  trackingNumber: string | null,
): Promise<boolean> {
  // Refuses while a label purchase is in flight ('purchasing') or unresolved
  // ('uncertain'): the purchase path requires an unfulfilled order to claim, so
  // D1's serialization lets exactly one of the two fulfillment routes win —
  // without this, a manual fulfil could land mid-purchase and the paid label's
  // tracking would silently lose to the hand-typed one. The fulfillable
  // predicate (paid, not fully refunded) lives in the UPDATE itself so a
  // refund landing between the route's check and this write still refuses.
  const result = await db
    .prepare(
      `UPDATE orders
         SET fulfillment_status = 'fulfilled', tracking_carrier = ?, tracking_number = ?,
             fulfilled_at = datetime('now')
       WHERE id = ?
         AND ${FULFILLABLE_ORDER_SQL}
         AND NOT EXISTS (
           SELECT 1 FROM shipping_labels
            WHERE order_id = orders.id AND status IN ('purchasing', 'uncertain')
         )`,
    )
    .bind(carrier, trackingNumber, id)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/**
 * Advance the Tibet -> Hangzhou leg by exactly one step. The guarded UPDATE
 * is the state machine: only the expected previous stage matches, only a
 * paid, not-fully-refunded, not-yet-fulfilled order may move, so a double
 * click, a skipped step, or a refund landing mid-request all refuse. The
 * notification row queues in the same batch, so the email can never be lost
 * between the state change and the queue insert.
 */
export async function advanceJourney(
  db: D1Database,
  id: number,
  action: 'tibet_shipped' | 'hangzhou_received',
): Promise<boolean> {
  const from = action === 'tibet_shipped' ? 'preparing' : 'tibet_shipped';
  const stamp = action === 'tibet_shipped' ? 'tibet_shipped_at' : 'hangzhou_received_at';
  const kind = action === 'tibet_shipped' ? 'journey-tibet-shipped' : 'journey-hangzhou-received';
  const results = await db.batch([
    db
      .prepare(
        `UPDATE orders
           SET journey_stage = ?, ${stamp} = datetime('now')
         WHERE id = ? AND journey_stage = ?
           AND fulfillment_status = 'unfulfilled'
           AND ${FULFILLABLE_ORDER_SQL}`,
      )
      .bind(action, id, from),
    db
      .prepare(
        `INSERT OR IGNORE INTO order_notifications (order_id, kind)
         SELECT id, ? FROM orders WHERE id = ? AND journey_stage = ?`,
      )
      .bind(kind, id, action),
  ]);
  return (results[0].meta?.changes ?? 0) > 0;
}

/** Revert an order to unfulfilled, clearing tracking. */
/** Attach a purchased label's document URL (fulfillOrder records the tracking). */
export async function setOrderLabelUrl(db: D1Database, id: number, url: string): Promise<void> {
  await db.prepare('UPDATE orders SET label_url = ? WHERE id = ?').bind(url, id).run();
}

export async function unfulfillOrder(db: D1Database, id: number): Promise<void> {
  await db
    .prepare(
      `UPDATE orders
         SET fulfillment_status = 'unfulfilled', tracking_carrier = NULL,
             tracking_number = NULL, fulfilled_at = NULL
       WHERE id = ?`,
    )
    .bind(id)
    .run();
}

/** Line items for an order, in insertion order. */
export async function listOrderItems(db: D1Database, orderId: number): Promise<OrderItem[]> {
  const { results } = await db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id')
    .bind(orderId)
    .all<OrderItem>();
  return results ?? [];
}

export interface OrderItemWithImage extends OrderItem {
  image_key: string | null;
  /** The product's prefixed public ID; null when the product row is gone. */
  product_public_id: string | null;
}

/** Line items joined to the product's current image_key + public ID (emails, admin). */
export async function listOrderItemsWithImages(
  db: D1Database,
  orderId: number,
): Promise<OrderItemWithImage[]> {
  const { results } = await db
    .prepare(
      `SELECT oi.*, p.image_key, p.public_id AS product_public_id
         FROM order_items oi
         LEFT JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = ? ORDER BY oi.id`,
    )
    .bind(orderId)
    .all<OrderItemWithImage>();
  return results ?? [];
}

export interface OrderItemSummary {
  order_id: number;
  name: string;
  quantity: number;
  image_key: string | null;
}

/**
 * Item name/quantity/thumbnail for a page of orders in ONE bounded query
 * (account order list). Caller passes at most a page of ids; an empty list
 * reads nothing. Read-only presentation data — no pricing or state.
 */
export async function listOrderItemSummaries(
  db: D1Database,
  orderIds: number[],
): Promise<Map<number, OrderItemSummary[]>> {
  const byOrder = new Map<number, OrderItemSummary[]>();
  const ids = [...new Set(orderIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length === 0) return byOrder;
  const placeholders = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT oi.order_id, oi.name, oi.quantity, p.image_key
         FROM order_items oi
         LEFT JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id IN (${placeholders}) ORDER BY oi.order_id, oi.id`,
    )
    .bind(...ids)
    .all<OrderItemSummary>();
  for (const row of results ?? []) {
    const list = byOrder.get(row.order_id) ?? [];
    list.push(row);
    byOrder.set(row.order_id, list);
  }
  return byOrder;
}

/**
 * Record a paid order and write its line items. New real checkouts atomically
 * reserve stock before leaving the store, so settlement consumes that reservation
 * without decrementing twice. Unreserved settlements (an expired reservation
 * that still has to record its stock) take the conditional decrement path.
 *
 * Idempotent on the provider session id (column is `provider_session_id` for
 * historical reasons; holds whichever provider's session id). A unique settlement
 * token claims the order inside the SAME D1 batch that inserts the header + items
 * and decrements stock. Parallel/re-delivered webhooks therefore cannot both apply
 * inventory, and any batch failure rolls the entire order back for a clean retry.
 * The return value is the claimed order id, or null when another delivery already
 * completed it; callers use that to send confirmation email once after commit.
 *
 * Demo follows the same reservation lifecycle as other new checkouts. This keeps
 * its end-to-end exercise realistic while the reservation guard prevents a
 * settlement from decrementing inventory twice.
 */
export async function recordPaidOrder(
  db: D1Database,
  o: PaidOrderInput,
  stockPurger?: StockTransitionPurger,
): Promise<number | null> {
  // Every checkout passes the ord_ id claimed with the guest registry row, so
  // an order no guest URL can reach cannot be minted here.
  const publicId = o.publicId;
  const settlementToken = crypto.randomUUID();
  const pendingExceptionIds = new Set<string>();
  const mintInventoryExceptionId = async (): Promise<string> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const candidate = generatePublicId('inventoryException');
      if (pendingExceptionIds.has(candidate)) continue;
      const exists = await db
        .prepare('SELECT public_id FROM order_inventory_exceptions WHERE public_id = ?')
        .bind(candidate)
        .first<{ public_id: string }>();
      if (!exists) {
        pendingExceptionIds.add(candidate);
        return candidate;
      }
    }
    throw new Error('inventory exception identity collision retry exhausted');
  };
  const orderValues = [
    o.providerSessionId,
    publicId,
    o.email,
    o.amountTotalCents,
    o.shippingCents ?? 0,
    o.shippingLabel ?? null,
    o.shippingWeightGrams ?? null,
    o.deliveryMethod ?? null,
    o.discountCents ?? 0,
    o.taxCents ?? 0,
    o.currency,
    o.shippingAddress ? JSON.stringify(o.shippingAddress) : null,
    o.paymentMethod ?? null,
    // Stripe PaymentIntent. Refund webhooks identify the charge and its payment
    // but not the session, so this is what charge.refunded resolves an order by.
    o.providerPaymentId ?? null,
  ] as const;
  const settlementStatuses = "('active', 'payment_pending', 'expired', 'failed')";
  const insertOrder = o.reservationId
    ? db
        .prepare(
          `INSERT INTO orders (provider_session_id, public_id, email, amount_total_cents, shipping_cents, shipping_label, shipping_weight_grams, delivery_method, discount_cents, tax_cents, currency, ship_address, status, payment_method, settlement_token, provider_payment_id)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, NULL, ?
            WHERE EXISTS (
              SELECT 1 FROM checkout_reservations
               WHERE public_id = ? AND status IN ${settlementStatuses}
            )
           ON CONFLICT(provider_session_id) DO NOTHING
           RETURNING id`,
        )
        .bind(...orderValues, o.reservationId)
    : db
        .prepare(
          `INSERT INTO orders (provider_session_id, public_id, email, amount_total_cents, shipping_cents, shipping_label, shipping_weight_grams, delivery_method, discount_cents, tax_cents, currency, ship_address, status, payment_method, settlement_token, provider_payment_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, NULL, ?)
           ON CONFLICT(provider_session_id) DO NOTHING
           RETURNING id`,
        )
        .bind(...orderValues);
  const stmts = [
    insertOrder,
    // Only one delivery can change NULL to its unique token. Every following
    // statement is conditional on that token, so a concurrent loser is a no-op.
    db
      .prepare(
        `UPDATE orders SET settlement_token = ?
          WHERE provider_session_id = ? AND settlement_token IS NULL
          RETURNING id`,
      )
      .bind(settlementToken, o.providerSessionId),
  ];
  const stockUpdates: Array<{
    statementIndex: number;
    productId: number;
    hasVariant: boolean;
    quantity: number;
  }> = [];

  const items = (o.items ?? []).map((item) => ({ ...item, needsClaim: !item.publicId }));
  for (const item of items) {
    if (item.publicId) {
      const claim = await db
        .prepare('SELECT order_public_id FROM order_item_ids WHERE public_id = ?')
        .bind(item.publicId)
        .first<{ order_public_id: string }>();
      if (!claim || claim.order_public_id !== publicId) {
        throw new Error(`Order item identity ${item.publicId} is not claimed by ${publicId}.`);
      }
      continue;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const candidate = generatePublicId('orderItem');
      const exists = await db
        .prepare(
          `SELECT public_id FROM order_item_ids WHERE public_id = ?
           UNION ALL SELECT public_id FROM order_items WHERE public_id = ? LIMIT 1`,
        )
        .bind(candidate, candidate)
        .first<{ public_id: string }>();
      if (!exists) {
        item.publicId = candidate;
        break;
      }
    }
    if (!item.publicId) throw new Error('order item identity collision retry exhausted');
  }
  const lateReservation = o.reservationStatus === 'expired' || o.reservationStatus === 'failed';
  const skipStock = Boolean(o.reservationId) && !lateReservation;
  for (const it of items) {
    const variantId = it.variantId ?? null;
    if (!it.publicId) {
      throw new Error('A settled order item must have a public identity.');
    }
    if (it.needsClaim) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO order_item_ids (public_id, order_public_id)
             SELECT ?, ? WHERE EXISTS (
               SELECT 1 FROM orders WHERE provider_session_id = ? AND settlement_token = ?
             )`,
          )
          .bind(it.publicId, publicId, o.providerSessionId, settlementToken),
      );
    }
    stmts.push(
      db
        .prepare(
          `INSERT INTO order_items
             (order_id, product_id, variant_id, size_variant_id, name, price_cents, quantity,
              public_id, file_key, file_name, file_mime, file_size_bytes, note)
           SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM orders
            WHERE provider_session_id = ? AND settlement_token = ?`,
        )
        .bind(
          it.productId,
          variantId,
          it.sizeVariantId ?? null,
          it.name,
          it.priceCents,
          it.quantity,
          it.publicId,
          it.fileKey ?? null,
          it.fileName ?? null,
          it.fileMime ?? null,
          it.fileSizeBytes ?? null,
          // Display-only text, bounded again here so nothing unvalidated can
          // reach a settled order whatever path built the item.
          settleItemNote(it.note),
          o.providerSessionId,
          settlementToken,
        ),
    );
    // A reservation already consumed this inventory before provider handoff.
    if (skipStock) continue;
    const exceptionPublicId = await mintInventoryExceptionId();
    if (variantId != null && !it.stockShared) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO order_inventory_exceptions
               (public_id, order_id, product_id, variant_id, requested_qty, consumed_qty, shortfall_qty)
             SELECT ?, o.id, ?, ?, ?,
                    MIN(COALESCE((SELECT stock FROM product_variants WHERE id = ?), 0), ?),
                    ? - MIN(COALESCE((SELECT stock FROM product_variants WHERE id = ?), 0), ?)
               FROM orders o
              WHERE o.provider_session_id = ? AND o.settlement_token = ?
                AND COALESCE((SELECT stock FROM product_variants WHERE id = ?), 0) < ?`,
          )
          .bind(
            exceptionPublicId,
            it.productId,
            variantId,
            it.quantity,
            variantId,
            it.quantity,
            it.quantity,
            variantId,
            it.quantity,
            o.providerSessionId,
            settlementToken,
            variantId,
            it.quantity,
          ),
      );
      stmts.push(
        db
          .prepare(
            `UPDATE product_variants SET stock = MAX(0, stock - ?)
              WHERE id = ? AND EXISTS (
                SELECT 1 FROM orders
                 WHERE provider_session_id = ? AND settlement_token = ?
              ) AND stock > 0
              RETURNING stock`,
          )
          .bind(it.quantity, variantId, o.providerSessionId, settlementToken),
      );
      if (it.productId != null) {
        stockUpdates.push({
          statementIndex: stmts.length - 1,
          productId: it.productId,
          hasVariant: true,
          quantity: it.quantity,
        });
      }
    } else if (it.productId != null) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO order_inventory_exceptions
               (public_id, order_id, product_id, variant_id, requested_qty, consumed_qty, shortfall_qty)
             SELECT ?, o.id, ?, ?, ?,
                    MIN(COALESCE((SELECT stock FROM products WHERE id = ?), 0), ?),
                    ? - MIN(COALESCE((SELECT stock FROM products WHERE id = ?), 0), ?)
               FROM orders o
              WHERE o.provider_session_id = ? AND o.settlement_token = ?
                AND COALESCE((SELECT stock FROM products WHERE id = ?), 0) < ?`,
          )
          .bind(
            exceptionPublicId,
            it.productId,
            variantId,
            it.quantity,
            it.productId,
            it.quantity,
            it.quantity,
            it.productId,
            it.quantity,
            o.providerSessionId,
            settlementToken,
            it.productId,
            it.quantity,
          ),
      );
      stmts.push(
        db
          .prepare(
            `UPDATE products SET stock = MAX(0, stock - ?)
              WHERE id = ? AND EXISTS (
                SELECT 1 FROM orders
                 WHERE provider_session_id = ? AND settlement_token = ?
              ) AND stock > 0
              RETURNING stock`,
          )
          .bind(it.quantity, it.productId, o.providerSessionId, settlementToken),
      );
      stockUpdates.push({
        statementIndex: stmts.length - 1,
        productId: it.productId,
        hasVariant: false,
        quantity: it.quantity,
      });
    }
  }

  if (o.reservationId) {
    stmts.push(
      db
        .prepare(
          `UPDATE checkout_reservations SET status = 'settled'
            WHERE public_id = ? AND status IN ${settlementStatuses} AND EXISTS (
              SELECT 1 FROM orders
               WHERE provider_session_id = ? AND settlement_token = ?
            )`,
        )
        .bind(o.reservationId, o.providerSessionId, settlementToken),
    );
  }

  // Notification outbox rows, atomic with the order: an order can never exist
  // without its email intent recorded. Both kinds are always inserted — whether
  // a kind actually applies (customer email present, notify-to configured,
  // email enabled at all) is a RUNTIME question answered at send time, where a
  // non-applicable row resolves to 'skipped'. Guarded on this invocation's
  // settlement-token claim like everything else in the batch; ON CONFLICT is
  // belt-and-braces for a re-run against an already-claimed order.
  for (const kind of o.suppressNotifications ? [] : ['customer-receipt', 'owner-notification'] as const) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO order_notifications (order_id, kind)
           SELECT id, ? FROM orders
            WHERE provider_session_id = ? AND settlement_token = ?
           ON CONFLICT(order_id, kind) DO NOTHING`,
        )
        .bind(kind, o.providerSessionId, settlementToken),
    );
  }

  if (o.settlePaymentHash) {
    stmts.push(
      db
        .prepare(
          // Correlated on the pending row's own hash (not the caller's
          // providerSessionId) so a malformed caller can never settle payment A
          // while inserting order B — the order must BE this payment's order.
          `UPDATE pending_payments SET status = 'settled'
            WHERE payment_hash = ? AND EXISTS (
              SELECT 1 FROM orders
               WHERE provider_session_id = pending_payments.payment_hash
                 AND settlement_token = ?
            )`,
        )
        .bind(o.settlePaymentHash, settlementToken),
    );
  }

  const results = await db.batch<{ id?: number; stock?: number }>(stmts);
  const claimed = results[1]?.results[0];
  if (!claimed?.id) return null;

  const changedProductIds = stockUpdates.flatMap((update) => {
    const after = results[update.statementIndex]?.results[0]?.stock;
    if (typeof after !== 'number') return [];
    // A clamped decrement returning zero started above zero because the update
    // guard excludes an already-empty row. Any positive result can reconstruct
    // the exact prior quantity.
    const before = after === 0 ? 1 : after + update.quantity;
    return visibleStockChanged(update.hasVariant, before, after)
      ? [update.productId]
      : [];
  });
  if (stockPurger && changedProductIds.length > 0) {
    const unique = [...new Set(changedProductIds)];
    const placeholders = unique.map(() => '?').join(',');
    const { results: products } = await db
      .prepare(`SELECT public_id FROM products WHERE id IN (${placeholders})`)
      .bind(...unique)
      .all<{ public_id: string | null }>();
    const publicIds = (products ?? [])
      .map((product) => product.public_id)
      .filter((publicId): publicId is string => typeof publicId === 'string');
    if (publicIds.length > 0) await stockPurger(publicIds);
  }
  return claimed.id;
}
