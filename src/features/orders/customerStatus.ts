import { orderStatus, type Locale } from '../i18n/locale.ts';

/**
 * Customer-facing order status, derived from the three stored axes
 * (payment status, fulfillment, refunded amount). `orders.status` alone
 * only ever says paid/refunded, so a shipped order and one still being
 * prepared looked identical to the buyer. Pure: no DB/env imports.
 */
export type CustomerOrderStatusKey =
  | 'refunded'
  | 'partially_refunded'
  | 'shipped'
  | 'preparing'
  | 'other';

export interface CustomerOrderStatusInput {
  status: string;
  fulfillment_status?: string | null;
  refunded_cents: number;
  amount_total_cents: number;
}

const LABELS: Record<Exclude<CustomerOrderStatusKey, 'other'>, { en: string; zh: string }> = {
  refunded: { en: 'Refunded', zh: '已退款' },
  partially_refunded: { en: 'Partially refunded', zh: '部分退款' },
  shipped: { en: 'Shipped', zh: '已发货' },
  preparing: { en: 'Preparing your order', zh: '备货中' },
};

export function customerOrderStatus(
  order: CustomerOrderStatusInput,
  locale: Locale,
): { key: CustomerOrderStatusKey; label: string } {
  const pick = (key: Exclude<CustomerOrderStatusKey, 'other'>) => ({
    key,
    label: locale === 'zh-CN' ? LABELS[key].zh : LABELS[key].en,
  });
  // A zero-total order (free/demo) is not "fully refunded" at 0 refunded.
  if (order.amount_total_cents > 0 && order.refunded_cents >= order.amount_total_cents) {
    return pick('refunded');
  }
  if (order.refunded_cents > 0) return pick('partially_refunded');
  if (order.fulfillment_status === 'fulfilled') return pick('shipped');
  if (order.status === 'paid') return pick('preparing');
  return { key: 'other', label: orderStatus(locale, order.status) };
}
