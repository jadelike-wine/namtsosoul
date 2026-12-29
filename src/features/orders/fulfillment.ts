// Whether an order may be marked fulfilled (shipped).
//
// Pure so the admin route, the label path, and tests share one rule:
// only a paid order that has not been fully refunded may ship. A partial
// refund still ships (the merchant kept part of the payment); a zero-total
// paid order ships too — `refunded_cents > 0` guards it from reading as
// fully refunded. Demo orders are 'paid', so they remain fulfillable for
// testing, matching the dashboard's paid-only todo count.

export type FulfillmentBlock = 'unpaid' | 'fully_refunded';

export interface FulfillableOrder {
  status: string;
  refunded_cents: number;
  amount_total_cents: number;
}

/** Why fulfillment must be refused, or null when the order may ship. */
export function fulfillmentBlock(order: FulfillableOrder): FulfillmentBlock | null {
  // Amounts first: a fully refunded order also carries status 'refunded',
  // and "fully refunded" is the more useful refusal reason.
  if (order.refunded_cents > 0 && order.refunded_cents >= order.amount_total_cents) {
    return 'fully_refunded';
  }
  if (order.status !== 'paid') return 'unpaid';
  return null;
}

/**
 * The same rule as a SQL predicate over an `orders` row, for the guarded
 * UPDATEs that must not race a refund landing between check and write.
 * Keep in step with fulfillmentBlock above.
 */
export const FULFILLABLE_ORDER_SQL =
  "status = 'paid' AND NOT (refunded_cents > 0 AND refunded_cents >= amount_total_cents)";
