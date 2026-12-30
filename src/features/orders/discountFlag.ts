/**
 * Read-only anomaly flag for unusually deep discounts.
 *
 * Promo codes live entirely in Stripe: the store records only the discount
 * amount, never which code was used, and settlement accepts any discount
 * ratio. A leaked or guessed 100%-off code would otherwise sit silently in
 * the order list. This flag only makes such orders visible in admin — it
 * never blocks, holds, or changes an order.
 */

/** Discounts above this share of the pre-discount subtotal get flagged. */
export const DISCOUNT_FLAG_SHARE = 0.5;

export interface DiscountFlagInput {
  amount_total_cents: number;
  shipping_cents: number;
  tax_cents: number;
  discount_cents: number;
}

/**
 * Discount as a share of the pre-discount merchandise subtotal
 * (total − shipping − tax + discount), or null when there is no discount
 * or the figures cannot support an honest ratio.
 */
export function discountShare(order: DiscountFlagInput): number | null {
  const { amount_total_cents, shipping_cents, tax_cents, discount_cents } = order;
  if (![amount_total_cents, shipping_cents, tax_cents, discount_cents].every(Number.isFinite)) {
    return null;
  }
  if (discount_cents <= 0) return null;
  const subtotal = amount_total_cents - shipping_cents - tax_cents + discount_cents;
  if (subtotal <= 0) return null;
  return discount_cents / subtotal;
}

/** Whole-percent label for a flagged discount, or null when not flagged. */
export function discountFlagPercent(order: DiscountFlagInput): number | null {
  const share = discountShare(order);
  if (share === null || share <= DISCOUNT_FLAG_SHARE) return null;
  return Math.round(share * 100);
}
