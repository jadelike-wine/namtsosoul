import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { listOrders } from '../../../features/orders/db';
import { parseOrderFilters, orderFilterClause, ORDER_EXPORT_ROW_LIMIT } from '../../../features/orders/filter';
import { getConfig } from '../../../config';
import { toMajorUnits, currencyDecimals } from '../../../config';
import { orderReference } from '../../../features/orders/number';
import { guardFormulaInjection } from '../../../features/shopify/csv';

export const prerender = false;

/** Hard cap on exported rows; one extra row is fetched to detect truncation. */
export const EXPORT_ROW_LIMIT = ORDER_EXPORT_ROW_LIMIT;

// Quote a CSV field only when it contains a comma, quote, or newline. Every
// field passes the formula-injection guard first (same guard as the Shopify
// export): customer-controlled email/tracking values starting with =, +, @
// or - must open as text in a spreadsheet, never execute. Plain numbers
// (including negative money) pass through byte-for-byte.
const esc = (v: unknown): string => {
  const s = guardFormulaInjection(v == null ? '' : String(v));
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
// Minor units → major-unit string, scaled by the order's own currency.
const money = (cents: number, currency: string): string =>
  toMajorUnits(cents, currency).toFixed(currencyDecimals(currency));

// GET /admin/orders/export.csv — download all orders as CSV.
export const GET: APIRoute = async ({ url, locals }) => {
  // Parsed with the same helpers the list page uses, so "Export these" returns
  // exactly the rows the merchant was looking at.
  const filter = orderFilterClause(
    parseOrderFilters(url.searchParams),
    locals.settings?.timeZone ?? getConfig().timeZone,
  );
  const fetched = await listOrders(env.DB, EXPORT_ROW_LIMIT + 1, 'created_at DESC', 0, filter);
  const truncated = fetched.length > EXPORT_ROW_LIMIT;
  const orders = truncated ? fetched.slice(0, EXPORT_ROW_LIMIT) : fetched;

  const header = [
    'Order', 'Date', 'Email', 'Status', 'Payment method', 'Fulfillment',
    'Subtotal', 'Shipping', 'Discount', 'Tax', 'Total', 'Currency',
    // Both refund components, so a bookkeeper can tell money the provider sent
    // back from money the merchant returned by hand. Net is what actually
    // stayed, and is the figure the dashboard's revenue agrees with (the
    // dashboard excludes demo orders; the Payment method column lets the
    // bookkeeper exclude them here too).
    'Provider refunded', 'Externally refunded', 'Total refunded', 'Net',
    'Refund state', 'Refund review',
    'Carrier', 'Tracking',
  ];
  const rows = orders.map((o) => [
    orderReference(o.public_id),
    o.created_at,
    o.email ?? '',
    o.status,
    o.payment_method ?? '',
    o.fulfillment_status,
    // subtotal = total − shipping − tax + discount
    money(o.amount_total_cents - o.shipping_cents - o.tax_cents + o.discount_cents, o.currency),
    money(o.shipping_cents, o.currency),
    money(o.discount_cents, o.currency),
    money(o.tax_cents, o.currency),
    money(o.amount_total_cents, o.currency),
    o.currency.toUpperCase(),
    money(o.provider_refunded_cents, o.currency),
    money(o.external_refunded_cents, o.currency),
    money(o.refunded_cents, o.currency),
    money(o.amount_total_cents - o.refunded_cents, o.currency),
    o.refunded_cents === 0
      ? 'none'
      : o.refunded_cents >= o.amount_total_cents
        ? 'full'
        : 'partial',
    o.refund_review_reason && !o.refund_reviewed_at ? o.refund_review_reason : '',
    o.tracking_carrier ?? '',
    o.tracking_number ?? '',
  ]);

  // BOM inside the first line so Excel opens UTF-8 (Chinese names/notes) in
  // the right encoding, matching the Shopify export.
  const csv = '\uFEFF' + [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="orders.csv"',
      'x-export-row-count': String(orders.length),
      // Truncation must never be silent: tooling (and a merchant checking
      // response headers) can see the export hit the cap.
      ...(truncated ? { 'x-export-truncated': '1' } : {}),
    },
  });
};
