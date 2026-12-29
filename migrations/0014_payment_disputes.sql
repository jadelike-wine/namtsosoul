-- Payment disputes (chargebacks) reported by a provider webhook.
--
-- Until now charge.dispute.* events fell through the webhook switch and were
-- dropped: the order stayed 'paid', remained fulfillable, and nothing in the
-- admin hinted that the bank had already taken the money back. This table is
-- the durable record of those events. It deliberately does NOT change order
-- status, refunded totals, or fulfillment — freezing shipment and submitting
-- evidence are policy decisions for a human; this only makes the dispute
-- visible (order-page banner + refund-review queue) before that decision.
--
-- One row per provider dispute, upserted as created/updated/closed events
-- arrive. order_id is resolved from provider_payment_id at write time and
-- stays NULL for a dispute whose payment no order claims yet — the row is
-- still kept, because the money really moved.
CREATE TABLE IF NOT EXISTS payment_disputes (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  provider              TEXT NOT NULL,
  provider_dispute_id   TEXT NOT NULL UNIQUE,
  provider_payment_id   TEXT,
  provider_charge_id    TEXT,
  order_id              INTEGER REFERENCES orders(id),
  amount_cents          INTEGER NOT NULL DEFAULT 0,
  currency              TEXT,
  -- Provider status verbatim (Stripe: warning_needs_response, needs_response,
  -- under_review, won, lost, warning_closed, charge_refunded, ...).
  status                TEXT NOT NULL,
  reason                TEXT,
  -- Evidence deadline, ISO timestamp, when the provider gives one.
  evidence_due_by       TEXT,
  last_event_type       TEXT,
  last_event_id         TEXT,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_payment_disputes_order
  ON payment_disputes(order_id);
