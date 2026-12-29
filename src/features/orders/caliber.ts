/**
 * The one reporting caliber for "a real sale": paid, and not a demo-checkout
 * simulation. Every aggregate a merchant reconciles against — dashboard
 * totals and daily chart, customer lifetime value, product sold counts, the
 * Shopify customer export — routes through this predicate so the same orders
 * can never be four different numbers on four surfaces (audit ㉛: the
 * dashboard once counted unpaid rows, the export once counted demo rows).
 *
 * `alias` qualifies the columns for joined queries (`paidRealOrderSql('o')`).
 * Pure string building, no DB handle, so unit tests can pin the exact SQL.
 */
export function paidRealOrderSql(alias = ''): string {
  const p = alias ? `${alias}.` : '';
  return `(${p}status = 'paid' AND (${p}payment_method IS NULL OR ${p}payment_method != 'demo'))`;
}

/** Unqualified form, for queries whose only orders table needs no alias. */
export const PAID_REAL_ORDER = paidRealOrderSql();

/**
 * Demo exclusion alone, for counters that legitimately include unpaid rows
 * (e.g. the dashboard customer card is NOT one of those any more — it uses
 * PAID_REAL_ORDER; this stays for the demo_count-style tallies).
 */
/**
 * Same-currency gate for money aggregates (audit ⑳/㉛): binds the store
 * currency twice; a NULL bind disables the gate for legacy callers. Orders
 * charged in another currency must never sum into store-currency totals.
 */
export const SAME_CURRENCY_ORDER = '(? IS NULL OR LOWER(currency) = LOWER(?))';

export const NON_DEMO_ORDER = "(payment_method IS NULL OR payment_method != 'demo')";
