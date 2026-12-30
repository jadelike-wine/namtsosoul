import { queryHref } from '../../pagination';
import { orderStatus, type Locale } from '../i18n/locale';

/**
 * Pure view helpers for the customer account center (`/account`).
 *
 * Kept out of the Astro page so tab routing, pagination links, and the
 * customer-facing status label can be unit-tested without the Workers runtime.
 * No `cloudflare:workers` import may ever land here.
 */
export type AccountTab = 'orders' | 'profile';

/** Resolve `?tab=` — Orders is the default and the fallback for unknown values. */
export function parseAccountTab(value: string | null | undefined): AccountTab {
  return value === 'profile' ? 'profile' : 'orders';
}

/** Link to a tab. Orders is the default, so its href omits `?tab=orders`. */
export function accountTabHref(tab: AccountTab): string {
  return tab === 'profile' ? queryHref('/account', { tab: 'profile' }) : '/account';
}

/** Link to one page of the Orders tab (page 1 carries no query string). */
export function accountOrdersPageHref(page: number): string {
  return queryHref('/account', { page: page > 1 ? page : undefined });
}

export interface AccountOrderStatusInput {
  status: string;
  fulfillment_status?: string | null;
  amount_total_cents: number;
  refunded_cents: number;
}

/**
 * Customer-facing status label.
 *
 * A partial refund is its own state: `orders.status` only flips to `refunded`
 * once the whole order is refunded, so a partial refund is recognised from the
 * amounts before falling back to the plain status lookup.
 */
export function accountOrderStatus(order: AccountOrderStatusInput, locale: Locale): string {
  if (order.refunded_cents > 0 && order.refunded_cents < order.amount_total_cents) {
    return locale === 'zh-CN' ? '部分退款' : 'Partially refunded';
  }
  // Shipped is the state the buyer is waiting on; plain "paid" hides it.
  if (order.fulfillment_status === 'fulfilled' && order.refunded_cents === 0) {
    return locale === 'zh-CN' ? '已发货' : 'Shipped';
  }
  return orderStatus(locale, order.status);
}

/** Order count caption for the Orders heading ("3 orders" / "共 3 笔订单"). */
export function orderCountLabel(count: number, locale: Locale): string {
  if (locale === 'zh-CN') return `共 ${count} 笔订单`;
  return `${count} ${count === 1 ? 'order' : 'orders'}`;
}

/**
 * Caption naming the zone order dates are formatted in. Dates use the store
 * time zone, not the visitor's, so an unlabelled date can look a day off.
 * Blank/unknown zones fall back to a generic caption rather than printing
 * an empty pair of parentheses.
 */
export function accountTimeZoneLabel(timeZone: string | null | undefined, locale: Locale): string {
  const zone = timeZone?.trim();
  if (!zone) return locale === 'zh-CN' ? '时间按商店时区显示' : 'Times shown in store time';
  return locale === 'zh-CN'
    ? `时间按商店时区（${zone}）显示`
    : `Times shown in store time (${zone})`;
}

export interface AccountOrderItemSummary {
  name: string;
  quantity: number;
}

/**
 * One-line "what did I buy" caption for an order row: first two item names
 * (with ×N when quantity > 1), then a localized remainder count. Blank names
 * are dropped rather than printed; no items yields null so the row simply
 * omits the line instead of showing an empty label.
 */
export function accountOrderItemsLabel(
  items: AccountOrderItemSummary[],
  locale: Locale,
): string | null {
  const named = items
    .map((i) => ({ name: i.name?.trim() ?? '', quantity: i.quantity }))
    .filter((i) => i.name.length > 0);
  if (named.length === 0) return null;
  const shown = named
    .slice(0, 2)
    .map((i) => (i.quantity > 1 ? `${i.name} \u00d7${i.quantity}` : i.name));
  const rest = named.length - shown.length;
  if (rest > 0) shown.push(locale === 'zh-CN' ? `等 ${rest} 件` : `+${rest} more`);
  return shown.join(locale === 'zh-CN' ? '、' : ', ');
}
