-- Two-stage shipping journey (Tibet -> Hangzhou -> customer abroad).
-- Stage 1 has no tracking number; the customer only gets email updates, so
-- the order records which leg it is on. Stage 2 is the existing fulfillment
-- (fulfillment_status='fulfilled' + tracking_number) and is not duplicated
-- here: journey_stage only ever holds 'preparing' | 'tibet_shipped' |
-- 'hangzhou_received', and 'shipped' is derived from fulfillment_status.
ALTER TABLE orders ADD COLUMN journey_stage TEXT NOT NULL DEFAULT 'preparing';
ALTER TABLE orders ADD COLUMN tibet_shipped_at TEXT;
ALTER TABLE orders ADD COLUMN hangzhou_received_at TEXT;
