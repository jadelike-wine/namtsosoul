// Admin order list filters.
//
// Same contract as sort.ts: the query param selects a FIXED SQL fragment from a
// whitelist and every value is bound, so nothing a caller types reaches SQL.
//
// The clause built here is shared by the list query and the count query on
// purpose. Filtering one but not the other is the classic pagination bug — the
// table shows 3 rows while the pager offers 12 pages of them.

export interface OrderFilters {
  status: OrderStatusFilter | null;
  fulfillment: 'fulfilled' | 'unfulfilled' | null;
  method: string | null;
  /** Only orders still needing refund reconciliation. */
  review: boolean;
  /** Substring match on customer email or tracking number. */
  search: string | null;
  /** Inclusive calendar-day bounds (YYYY-MM-DD) in the store time zone. */
  from: string | null;
  to: string | null;
  /** Why the date bounds were rejected, for a bilingual page error. */
  dateError: 'invalid' | 'range' | null;
}

/** Hard cap on CSV export rows; the list page warns before the merchant clicks. */
export const ORDER_EXPORT_ROW_LIMIT = 100_000;

export type OrderStatusFilter = 'paid' | 'partially_refunded' | 'refunded' | 'pending';

/**
 * Payment states, as a merchant thinks of them.
 *
 * Refund state is DERIVED from the amounts rather than read from
 * `orders.status`, which only records 'pending' | 'paid' | 'refunded' and so
 * cannot express a partial refund at all. `refunded_cents > 0` guards the full
 * case because a zero-total order would otherwise satisfy `>= amount_total`.
 * The four are mutually exclusive and cover every row.
 */
const STATUS: Record<OrderStatusFilter, string> = {
  paid: "status = 'paid' AND refunded_cents = 0",
  partially_refunded: 'refunded_cents > 0 AND refunded_cents < amount_total_cents',
  refunded: 'refunded_cents > 0 AND refunded_cents >= amount_total_cents',
  pending: "status = 'pending'",
};

export const ORDER_STATUS_OPTIONS: { value: OrderStatusFilter; label: string }[] = [
  { value: 'paid', label: 'Paid' },
  { value: 'partially_refunded', label: 'Partially refunded' },
  { value: 'refunded', label: 'Refunded' },
  { value: 'pending', label: 'Unpaid' },
];

export const ORDER_METHOD_OPTIONS: { value: string; label: string }[] = [
  { value: 'stripe', label: 'Card (Stripe)' },
  { value: 'lightning', label: 'Lightning' },
  { value: 'opennode', label: 'Bitcoin (OpenNode)' },
  { value: 'paypal', label: 'PayPal' },
  { value: 'demo', label: 'Demo' },
];

const isStatus = (v: string | null): v is OrderStatusFilter =>
  v !== null && Object.prototype.hasOwnProperty.call(STATUS, v);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date in YYYY-MM-DD form (2026-02-30 is not one). */
function isCalendarDate(v: string): boolean {
  if (!DATE_RE.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function parseOrderFilters(params: URLSearchParams): OrderFilters {
  const status = params.get('status');
  const fulfillment = params.get('fulfillment');
  const method = params.get('method');
  const search = params.get('search')?.trim().slice(0, 200) || null;
  const rawFrom = params.get('from')?.trim() || null;
  const rawTo = params.get('to')?.trim() || null;
  const from = rawFrom && isCalendarDate(rawFrom) ? rawFrom : null;
  const to = rawTo && isCalendarDate(rawTo) ? rawTo : null;
  const dateError =
    (rawFrom && !from) || (rawTo && !to)
      ? 'invalid'
      : from && to && from > to
        ? 'range'
        : null;
  return {
    status: isStatus(status) ? status : null,
    fulfillment:
      fulfillment === 'fulfilled' || fulfillment === 'unfulfilled' ? fulfillment : null,
    method: ORDER_METHOD_OPTIONS.some((o) => o.value === method) ? method : null,
    review: params.get('review') === '1',
    search,
    from,
    to,
    dateError,
  };
}

/**
 * UTC instant (epoch ms) of local midnight on `date` in `timeZone`.
 * Iterates the zone offset twice so DST transition days land correctly;
 * an unknown zone falls back to UTC rather than throwing on the list page.
 */
function zonedMidnightUtcMs(date: string, timeZone: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const target = Date.UTC(y, m - 1, d);
  try {
    let guess = target;
    for (let i = 0; i < 2; i++) {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      }).formatToParts(new Date(guess));
      const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
      const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
      const next = target - (asUtc - guess);
      if (next === guess) break;
      guess = next;
    }
    return guess;
  } catch {
    return target;
  }
}

/** 'YYYY-MM-DD HH:MM:SS' UTC — the stored created_at format, lexicographically comparable. */
const utcStamp = (ms: number): string =>
  new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

const escapeLike = (term: string): string => term.replace(/[\\%_]/g, (c) => `\\${c}`);

/** True when any filter is narrowing the list (drives the "clear" affordance). */
export function hasOrderFilters(f: OrderFilters): boolean {
  return (
    f.status !== null || f.fulfillment !== null || f.method !== null || f.review ||
    f.search !== null || f.from !== null || f.to !== null
  );
}

/** The filters as query params, for building sort/pagination links that keep them. */
export function orderFilterParams(f: OrderFilters): Record<string, string | undefined> {
  return {
    status: f.status ?? undefined,
    fulfillment: f.fulfillment ?? undefined,
    method: f.method ?? undefined,
    review: f.review ? '1' : undefined,
    search: f.search ?? undefined,
    from: f.from ?? undefined,
    to: f.to ?? undefined,
  };
}

/**
 * `WHERE …` (or an empty string) plus its bound values. Pass the same result to
 * both the list and the count.
 */
export function orderFilterClause(
  f: OrderFilters,
  timeZone = 'UTC',
): { where: string; params: string[] } {
  const parts: string[] = [];
  const params: string[] = [];

  if (f.status) parts.push(`(${STATUS[f.status]})`);
  if (f.fulfillment) {
    parts.push('fulfillment_status = ?');
    params.push(f.fulfillment);
  }
  if (f.method) {
    parts.push('payment_method = ?');
    params.push(f.method);
  }
  if (f.review) parts.push('refund_review_reason IS NOT NULL AND refund_reviewed_at IS NULL');
  if (f.search) {
    // Email or tracking number, substring, case-insensitive; LIKE wildcards in
    // the term are escaped so a literal % or _ cannot widen the match.
    parts.push(
      "(email LIKE ? ESCAPE '\\' COLLATE NOCASE OR tracking_number LIKE ? ESCAPE '\\' COLLATE NOCASE)",
    );
    const pattern = `%${escapeLike(f.search)}%`;
    params.push(pattern, pattern);
  }
  // Date bounds are store-zone calendar days; created_at is stored UTC text,
  // so convert the zoned midnights once here. `to` is inclusive: strictly
  // before the next zoned midnight. Rejected bounds filter nothing — the page
  // shows the error instead of silently returning a wrong range.
  if (!f.dateError && f.from) {
    parts.push('created_at >= ?');
    params.push(utcStamp(zonedMidnightUtcMs(f.from, timeZone)));
  }
  if (!f.dateError && f.to) {
    const [y, m, d] = f.to.split('-').map(Number);
    const nextDay = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    parts.push('created_at < ?');
    params.push(utcStamp(zonedMidnightUtcMs(nextDay, timeZone)));
  }

  return {
    where: parts.length ? `WHERE ${parts.join(' AND ')}` : '',
    params,
  };
}
