import type { D1Database } from '@cloudflare/workers-types';
import type { Order } from '../orders/db';

/**
 * Customers are not a stored entity — minshop is guest-checkout. This is a
 * read-only view derived from the orders table (grouped by email), so there's
 * no extra PII collected beyond what orders already hold.
 */
export interface CustomerSummary {
  email: string;
  /** Paid, non-demo orders only — same caliber as the Shopify export. */
  orders: number;
  lifetime_cents: number;
  last_order: string;
  /** Every order row for the email, for detail-page pagination. */
  all_orders?: number;
}

/**
 * Paid-and-real predicate for lifetime aggregates: unpaid/failed rows and
 * demo-checkout simulations never count as customer spend (the Shopify
 * export's total_spent uses status='paid'; demo is excluded on top).
 */
const PAID_REAL = "status = 'paid' AND (payment_method IS NULL OR payment_method != 'demo')";

/** Distinct customers (by email) with order count, lifetime value, last order. */
export async function listCustomers(
  db: D1Database,
  orderBy = 'lifetime_cents DESC',
  limit = 50,
  offset = 0,
  search = '',
): Promise<CustomerSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT lower(email) AS email,
              SUM(CASE WHEN ${PAID_REAL} THEN 1 ELSE 0 END) AS orders,
              COALESCE(SUM(CASE WHEN ${PAID_REAL}
                                THEN amount_total_cents - refunded_cents ELSE 0 END), 0)
                                                            AS lifetime_cents,
              MAX(created_at)                       AS last_order
         FROM orders
        WHERE email IS NOT NULL AND email != ''
          AND (?1 = '' OR email LIKE '%' || ?1 || '%' ESCAPE '\\')
        GROUP BY lower(email)
        ORDER BY ${orderBy}
        LIMIT ?2 OFFSET ?3`,
    )
    .bind(escapeLike(search.trim()), limit, offset)
    .all<CustomerSummary>();
  return results ?? [];
}

/** Escape LIKE wildcards in a merchant-typed search term. */
function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Distinct customer count. The dashboard passes `excludeDemo` so demo
 * checkout simulations don't inflate the customer card; the customers page
 * counts everyone its list can show.
 */
export async function countCustomers(
  db: D1Database,
  { excludeDemo = false, search = '' }: { excludeDemo?: boolean; search?: string } = {},
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(DISTINCT lower(email)) AS n FROM orders
        WHERE email IS NOT NULL AND email != ''
        ${excludeDemo ? "AND (payment_method IS NULL OR payment_method != 'demo')" : ''}
        AND (?1 = '' OR email LIKE '%' || ?1 || '%' ESCAPE '\\')`,
    )
    .bind(escapeLike(search.trim()))
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Aggregate for one customer, used by the detail header independently of its page. */
export async function getCustomerSummary(
  db: D1Database,
  email: string,
  _opts: { caseInsensitive?: boolean } = {}, // kept for call-site compat; always NOCASE now
): Promise<CustomerSummary | null> {
  return db
    .prepare(
      `SELECT ?1 AS email,
              SUM(CASE WHEN ${PAID_REAL} THEN 1 ELSE 0 END) AS orders,
              COALESCE(SUM(CASE WHEN ${PAID_REAL}
                                THEN amount_total_cents - refunded_cents ELSE 0 END), 0)
                                                            AS lifetime_cents,
              COUNT(*) AS all_orders,
              MAX(created_at) AS last_order
         FROM orders
        WHERE email = ?1 COLLATE NOCASE
       HAVING COUNT(*) > 0`,
    )
    .bind(email)
    .first<CustomerSummary>();
}

/** One page of orders for a customer email, newest first. */
export async function getCustomerOrders(
  db: D1Database,
  email: string,
  limit = 50,
  offset = 0,
): Promise<Order[]> {
  const { results } = await db
    .prepare('SELECT * FROM orders WHERE email = ? COLLATE NOCASE ORDER BY created_at DESC LIMIT ? OFFSET ?')
    .bind(email, limit, offset)
    .all<Order>();
  return results ?? [];
}

/**
 * Whether this email also has a registered customer account (vs guest
 * checkout only), for the admin customer detail page. Account emails are
 * stored lowercased; compare NOCASE anyway so order-email casing variants
 * still match. Returns null when the accounts table is unavailable
 * (pre-migration database) so the page can omit the line rather than
 * claim "guest".
 */
export async function hasCustomerAccount(
  db: D1Database,
  email: string,
): Promise<boolean | null> {
  try {
    const row = await db
      .prepare('SELECT 1 AS found FROM customer_accounts WHERE email = ? COLLATE NOCASE LIMIT 1')
      .bind(email.trim())
      .first<{ found: number }>();
    return row !== null;
  } catch {
    return null;
  }
}
