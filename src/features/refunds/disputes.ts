// Payment disputes (chargebacks): durable record + merchant visibility.
//
// A dispute means the customer's bank has taken, or is about to take, the
// money back — while the order still reads 'paid' and can still be shipped.
// Recording the event and flagging the order is the whole job here: order
// status, refunded totals and fulfillment are deliberately NOT touched.
// Freezing shipment, submitting evidence, or booking a lost dispute as a
// refund are human/policy decisions (see audit ⑩); silently guessing at
// them would corrupt the refund ledger, which is otherwise exact.

import type { DisputeInput } from '../payments/provider';

/** Statuses after which a dispute needs no response. Stripe vocabulary. */
const TERMINAL_STATUSES = new Set(['won', 'lost', 'warning_closed', 'charge_refunded']);

/** Terminal outcomes where the merchant keeps the money. */
const FAVOURABLE_STATUSES = new Set(['won', 'warning_closed']);

export function isTerminalDisputeStatus(status: string): boolean {
  return TERMINAL_STATUSES.has(status);
}

export interface PaymentDispute {
  id: number;
  provider: string;
  provider_dispute_id: string;
  provider_payment_id: string | null;
  provider_charge_id: string | null;
  order_id: number | null;
  amount_cents: number;
  currency: string | null;
  status: string;
  reason: string | null;
  evidence_due_by: string | null;
  last_event_type: string | null;
  last_event_id: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Persist a verified dispute event, resolving its order by payment id.
 *
 * Idempotent per dispute: created/updated/closed (and redeliveries) upsert
 * the one row. A terminal status is never downgraded by a late-arriving
 * non-terminal event — webhooks are not ordered, and resurrecting a won
 * dispute as 'needs_response' would send the merchant chasing a closed case.
 *
 * When the dispute lands on an order, the order joins the existing
 * refund-review queue (dashboard count + orders filter) under reason
 * 'payment_dispute' — unless a different review is already open, whose
 * reason is not overwritten; the dispute banner on the order page shows
 * regardless. A favourable close acknowledges that queue entry when no
 * other dispute on the order is still open; a lost dispute stays queued,
 * because the money is gone and a human still has to book it.
 *
 * Throws if the write fails — the caller should 5xx so the provider
 * retries, because at that point we hold no record of the dispute at all.
 */
export async function persistDisputeEvent(
  db: D1Database,
  provider: string,
  input: DisputeInput,
): Promise<{ orderId: number | null }> {
  const order = input.providerPaymentId
    ? await db
        .prepare('SELECT id FROM orders WHERE provider_payment_id = ?')
        .bind(input.providerPaymentId)
        .first<{ id: number }>()
    : null;
  const orderId = order?.id ?? null;

  await db
    .prepare(
      `INSERT INTO payment_disputes (
         provider, provider_dispute_id, provider_payment_id, provider_charge_id,
         order_id, amount_cents, currency, status, reason, evidence_due_by,
         last_event_type, last_event_id, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT(provider_dispute_id) DO UPDATE SET
         provider_payment_id = COALESCE(excluded.provider_payment_id, payment_disputes.provider_payment_id),
         provider_charge_id  = COALESCE(excluded.provider_charge_id, payment_disputes.provider_charge_id),
         order_id            = COALESCE(payment_disputes.order_id, excluded.order_id),
         amount_cents        = CASE
                                 WHEN payment_disputes.status IN ('won', 'lost', 'warning_closed', 'charge_refunded')
                                  AND excluded.status NOT IN ('won', 'lost', 'warning_closed', 'charge_refunded')
                                 THEN payment_disputes.amount_cents
                                 ELSE excluded.amount_cents
                               END,
         currency            = COALESCE(excluded.currency, payment_disputes.currency),
         status              = CASE
                                 WHEN payment_disputes.status IN ('won', 'lost', 'warning_closed', 'charge_refunded')
                                  AND excluded.status NOT IN ('won', 'lost', 'warning_closed', 'charge_refunded')
                                 THEN payment_disputes.status
                                 ELSE excluded.status
                               END,
         reason              = COALESCE(excluded.reason, payment_disputes.reason),
         evidence_due_by     = COALESCE(excluded.evidence_due_by, payment_disputes.evidence_due_by),
         last_event_type     = excluded.last_event_type,
         last_event_id       = excluded.last_event_id,
         updated_at          = datetime('now')`,
    )
    .bind(
      provider,
      input.providerDisputeId,
      input.providerPaymentId,
      input.providerChargeId,
      orderId,
      input.amountCents,
      input.currency,
      input.status,
      input.reason,
      input.evidenceDueBy,
      input.eventType,
      input.eventId,
    )
    .run();

  if (orderId === null) return { orderId };

  // Queue decisions follow the STORED status, not the incoming event's: a
  // late non-terminal event after a terminal close must neither reopen the
  // queue nor overwrite the amount (guarded in the upsert above).
  const stored = await db
    .prepare('SELECT status FROM payment_disputes WHERE provider_dispute_id = ?')
    .bind(input.providerDisputeId)
    .first<{ status: string }>();
  const storedStatus = stored?.status ?? input.status;

  if (!isTerminalDisputeStatus(storedStatus)) {
    // Join the review queue without clobbering a different open review.
    // Reopen our own previously-acknowledged entry: a new dispute (or a
    // dispute moving again) after the merchant marked the last one reviewed
    // is exactly the thing that must not stay quietly resolved.
    await db
      .prepare(
        `UPDATE orders
            SET refund_review_reason = 'payment_dispute',
                refund_reviewed_at = NULL,
                refund_reviewed_by = NULL
          WHERE id = ?
            AND (refund_review_reason IS NULL OR refund_review_reason = 'payment_dispute')`,
      )
      .bind(orderId)
      .run();
  } else if (FAVOURABLE_STATUSES.has(storedStatus)) {
    // Won/closed in our favour and nothing else still open on this order:
    // clear the queue entry this dispute opened. A lost dispute keeps it.
    await db
      .prepare(
        `UPDATE orders
            SET refund_reviewed_at = datetime('now'), refund_reviewed_by = 'provider'
          WHERE id = ?
            AND refund_review_reason = 'payment_dispute'
            AND refund_reviewed_at IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM payment_disputes
               WHERE order_id = ?
                 AND status NOT IN ('won', 'lost', 'warning_closed', 'charge_refunded')
            )`,
      )
      .bind(orderId, orderId)
      .run();
  }

  return { orderId };
}

/** Disputes recorded against an order, newest first (order-page banner). */
export async function listDisputesForOrder(
  db: D1Database,
  orderId: number,
): Promise<PaymentDispute[]> {
  const { results } = await db
    .prepare(
      'SELECT * FROM payment_disputes WHERE order_id = ? ORDER BY created_at DESC, id DESC',
    )
    .bind(orderId)
    .all<PaymentDispute>();
  return results ?? [];
}
