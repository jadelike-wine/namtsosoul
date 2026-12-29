import type { D1Database } from '@cloudflare/workers-types';
import type { Order } from '../orders/db';

/**
 * Customers are not a stored entity — minshop is guest-checkout. This is a
 * read-only view derived from the orders table (grouped by email), so there's
 * no extra PII collected beyond what orders already hold.
 */
export interface CustomerSummary {
  email: string;
  orders: number;
  lifetime_cents: number;
  last_order: string;
}

/** Distinct customers (by email) with order count, lifetime value, last order. */
export async function listCustomers(
  db: D1Database,
  orderBy = 'lifetime_cents DESC',
  limit = 50,
  offset = 0,
): Promise<CustomerSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT email,
              COUNT(*)                              AS orders,
              SUM(amount_total_cents - refunded_cents) AS lifetime_cents,
              MAX(created_at)                       AS last_order
         FROM orders
        WHERE email IS NOT NULL AND email != ''
        GROUP BY email
        ORDER BY ${orderBy}
        LIMIT ? OFFSET ?`,
    )
    .bind(limit, offset)
    .all<CustomerSummary>();
  return results ?? [];
}

/**
 * Distinct customer count. The dashboard passes `excludeDemo` so demo
 * checkout simulations don't inflate the customer card; the customers page
 * counts everyone its list can show.
 */
export async function countCustomers(
  db: D1Database,
  { excludeDemo = false }: { excludeDemo?: boolean } = {},
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(DISTINCT email) AS n FROM orders
        WHERE email IS NOT NULL AND email != ''
        ${excludeDemo ? "AND (payment_method IS NULL OR payment_method != 'demo')" : ''}`,
    )
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Aggregate for one customer, used by the detail header independently of its page. */
export async function getCustomerSummary(
  db: D1Database,
  email: string,
  { caseInsensitive = false }: { caseInsensitive?: boolean } = {},
): Promise<CustomerSummary | null> {
  return db
    .prepare(
      `SELECT ?1 AS email,
              COUNT(*) AS orders,
              SUM(amount_total_cents - refunded_cents) AS lifetime_cents,
              MAX(created_at) AS last_order
         FROM orders
        WHERE email = ?1 ${caseInsensitive ? 'COLLATE NOCASE' : ''}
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
    .prepare('SELECT * FROM orders WHERE email = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
    .bind(email, limit, offset)
    .all<Order>();
  return results ?? [];
}
