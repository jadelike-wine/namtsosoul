-- Checkout attempts are separate from the paid-order ledger.
CREATE TABLE paypal_checkouts (
  public_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'live')),
  merchant_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','processing','paid','failed','cancelled','refunded','partially_refunded','reversed')),
  order_id TEXT,
  capture_id TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  expires_at TEXT NOT NULL DEFAULT (datetime('now', '+30 minutes')),
  processing_at TEXT,
  capture_lease_until TEXT,
  reconciled_at TEXT,
  paid_at TEXT,
  refunded_at TEXT
);
CREATE UNIQUE INDEX paypal_open_checkout ON paypal_checkouts(environment, session_id)
  WHERE status IN ('pending','processing','paid','refunded','partially_refunded','reversed');
CREATE UNIQUE INDEX paypal_order_identity ON paypal_checkouts(environment, order_id);
CREATE UNIQUE INDEX paypal_capture_identity ON paypal_checkouts(environment, capture_id);
CREATE INDEX paypal_checkout_expiry ON paypal_checkouts(status, expires_at);

CREATE TABLE paypal_webhook_events (
  environment TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  processed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (environment, event_id)
);

-- Keep PayPal settlement atomic with the existing order/inventory batch.
CREATE TRIGGER paypal_record_paid AFTER INSERT ON orders
WHEN NEW.payment_method = 'paypal'
BEGIN
  UPDATE paypal_checkouts SET status = 'paid', paid_at = datetime('now')
    WHERE public_id = NEW.public_id AND capture_id = NEW.provider_payment_id
      AND status = 'processing';
  SELECT RAISE(ABORT, 'PayPal checkout is not ready to settle') WHERE changes() != 1;
END;

-- Also protects fulfillment paths that write directly (e.g. shipping labels).
CREATE TRIGGER paypal_sandbox_fulfillment BEFORE UPDATE OF fulfillment_status ON orders
WHEN NEW.fulfillment_status = 'fulfilled' AND NEW.payment_method = 'paypal'
  AND EXISTS (SELECT 1 FROM paypal_checkouts WHERE public_id = NEW.public_id AND environment = 'sandbox')
BEGIN
  SELECT RAISE(ABORT, 'PayPal sandbox orders cannot be fulfilled');
END;
