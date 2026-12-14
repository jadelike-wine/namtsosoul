-- 0001_init.sql - the current schema in one migration.
--
-- The historical chain (0001..0046) was collapsed into this file: the store has
-- never been public, so no database in the wild has to be upgraded through the
-- transitional steps (backfills, column renames, legacy-shaped rows). An
-- existing LOCAL test database can be deleted (npm run reset:local); the
-- deployed test database must be rebuilt once (npm run reset:remote) before
-- running npm run deploy.
--
-- New schema changes still get a new numbered migration: never edit this file
-- once it has run anywhere.

CREATE TABLE products (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL,
  description   TEXT,
  price_cents   INTEGER NOT NULL,
  currency      TEXT    NOT NULL DEFAULT 'usd',
  image_key     TEXT,                         -- R2 object key for product image
  stock         INTEGER NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
, slug TEXT, variant_label TEXT, related_ids TEXT, weight_grams INTEGER, requires_shipping INTEGER NOT NULL DEFAULT 1, public_id TEXT, file_key TEXT, file_name TEXT, file_mime TEXT, file_size_bytes INTEGER, vendor        TEXT, product_type   TEXT, tags           TEXT, barcode        TEXT, compare_at_cents INTEGER, cost_cents      INTEGER, seo_title       TEXT, seo_description TEXT, short_description TEXT, specs_json        TEXT, design_story      TEXT);

CREATE TABLE orders (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_session_id   TEXT    UNIQUE,
  email               TEXT,
  amount_total_cents  INTEGER NOT NULL,
  currency            TEXT    NOT NULL DEFAULT 'usd',
  status              TEXT    NOT NULL DEFAULT 'pending',
  created_at          TEXT    NOT NULL DEFAULT (datetime('now'))
, public_id TEXT, discount_cents INTEGER NOT NULL DEFAULT 0, tax_cents INTEGER NOT NULL DEFAULT 0, fulfillment_status TEXT NOT NULL DEFAULT 'unfulfilled', tracking_carrier TEXT, tracking_number TEXT, fulfilled_at TEXT, shipping_cents INTEGER NOT NULL DEFAULT 0, ship_address TEXT, payment_method TEXT, settlement_token TEXT, provider_payment_id TEXT, provider_refunded_cents INTEGER NOT NULL DEFAULT 0, external_refunded_cents INTEGER NOT NULL DEFAULT 0, refund_review_reason TEXT, refund_reviewed_at TEXT, refund_reviewed_by TEXT, refunded_cents INTEGER
  GENERATED ALWAYS AS (
    MIN(amount_total_cents, provider_refunded_cents + external_refunded_cents)
  ) VIRTUAL, shipping_label TEXT, shipping_weight_grams INTEGER, label_url TEXT, delivery_method TEXT);

CREATE TABLE order_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER NOT NULL REFERENCES orders(id),
  product_id  INTEGER REFERENCES products(id),
  name        TEXT    NOT NULL,
  price_cents INTEGER NOT NULL,
  quantity    INTEGER NOT NULL DEFAULT 1
, variant_id INTEGER, public_id TEXT, file_key TEXT, file_name TEXT, file_mime TEXT, file_size_bytes INTEGER, downloads INTEGER NOT NULL DEFAULT 0, note TEXT);

CREATE VIRTUAL TABLE products_fts USING fts5(
  name,
  description,
  content='products',
  content_rowid='id'
);

CREATE TABLE categories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  slug       TEXT NOT NULL UNIQUE,
  parent_id  INTEGER REFERENCES categories(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
, public_id TEXT, size_template TEXT);

CREATE TABLE product_categories (
  product_id  INTEGER NOT NULL REFERENCES products(id),
  category_id INTEGER NOT NULL REFERENCES categories(id),
  PRIMARY KEY (product_id, category_id)
);

CREATE TABLE product_images (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  image_key  TEXT    NOT NULL,
  position   INTEGER NOT NULL DEFAULT 0
, alt TEXT, public_id TEXT);

CREATE TABLE pending_payments (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id           TEXT    NOT NULL UNIQUE,   -- customer pay-page + order token
  payment_hash        TEXT    NOT NULL UNIQUE,   -- settlement key (LN payment hash / charge id)
  backend             TEXT    NOT NULL,          -- 'phoenixd' | 'lnbits' | 'opennode'
  bolt11              TEXT,                       -- invoice to render on /pay (null for opennode)
  amount_sat          INTEGER,                    -- invoice amount in sats (null for opennode)
  amount_total_cents  INTEGER NOT NULL,          -- fiat total recorded on the order
  currency            TEXT    NOT NULL,
  email               TEXT,
  items               TEXT,                       -- JSON cart snapshot (→ order_items + stock)
  status              TEXT    NOT NULL DEFAULT 'pending', -- 'pending' | 'settled' | 'expired'
  expires_at          TEXT,
  created_at          TEXT    NOT NULL DEFAULT (datetime('now'))
, shipping_cents INTEGER NOT NULL DEFAULT 0, ship_address TEXT, reservation_id TEXT, shipping_label TEXT, shipping_weight_grams INTEGER, delivery_method TEXT);

CREATE TABLE product_variants (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  label       TEXT    NOT NULL,            -- "Small", "Red"
  price_cents INTEGER NOT NULL,            -- the variant's full price (minor units)
  stock       INTEGER NOT NULL DEFAULT 0,
  sku         TEXT,
  position    INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1
, image_id INTEGER, weight_grams INTEGER, public_id TEXT, compare_at_cents INTEGER, cost_cents      INTEGER, barcode         TEXT, size_kind INTEGER NOT NULL DEFAULT 0, stock_shared INTEGER NOT NULL DEFAULT 0);

CREATE TABLE product_extras (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id        INTEGER NOT NULL REFERENCES products(id),
  label             TEXT    NOT NULL,      -- "Gift wrap"
  price_delta_cents INTEGER NOT NULL DEFAULT 0, -- +500 (can be 0)
  position          INTEGER NOT NULL DEFAULT 0,
  active            INTEGER NOT NULL DEFAULT 1
, public_id TEXT);

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE checkout_reservations (
  public_id   TEXT PRIMARY KEY,
  items       TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active', -- active | payment_pending | settled | released
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
, terminal_at TEXT);

CREATE TABLE refunds (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id           TEXT    NOT NULL UNIQUE,
  order_id            INTEGER NOT NULL REFERENCES orders(id),

  -- provider_api      minshop called the provider's refund API
  -- provider_sync     provider told us a total we didn't have (webhook/manual sync)
  -- manual_external   money returned outside the provider, recorded by hand
  -- manual_reversal   corrects a mistaken manual/demo entry; moves no money
  -- demo              demo order bookkeeping; never touches a provider
  -- legacy            backfilled from refunded_cents at this migration
  kind                TEXT    NOT NULL,

  -- pending → succeeded | failed | canceled. `pending` doubles as the claim
  -- that makes the guarded refund batch idempotent (see features/refunds).
  status              TEXT    NOT NULL DEFAULT 'pending',

  -- Always the DELTA this row represents, never a cumulative total — including
  -- for provider_sync rows, which record only the amount the provider's new
  -- total advanced by. Negative for manual_reversal.
  amount_cents        INTEGER NOT NULL,

  provider            TEXT,
  provider_refund_id  TEXT,
  provider_event_id   TEXT,
  reason              TEXT,
  note                TEXT,
  created_by          TEXT,

  -- Full (not partial) UNIQUE: ON CONFLICT can only target a full unique index.
  idempotency_key     TEXT    NOT NULL UNIQUE,

  -- Multiple NULLs are allowed under UNIQUE in SQLite, so this permits any
  -- number of non-reversal rows while allowing each refund to be voided once.
  reverses_refund_id  INTEGER UNIQUE REFERENCES refunds(id),

  created_at          TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE refund_sync_events (
  provider_event_id         TEXT    PRIMARY KEY,
  provider                  TEXT    NOT NULL,
  provider_payment_id       TEXT,
  provider_charge_id        TEXT,
  -- The provider's ABSOLUTE cumulative refunded total for that charge.
  cumulative_refunded_cents INTEGER NOT NULL,
  currency                  TEXT,
  -- pending → processed | unmatched | failed | dismissed
  -- `dismissed` is the terminal state for a conflict a human resolved out of
  -- band; without it the reconciliation queue could never empty.
  status                    TEXT    NOT NULL DEFAULT 'pending',
  attempts                  INTEGER NOT NULL DEFAULT 0,
  last_error                TEXT,
  created_at                TEXT    NOT NULL DEFAULT (datetime('now')),
  processed_at              TEXT
);

CREATE TABLE media (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  image_key     TEXT    NOT NULL UNIQUE,
  original_name TEXT    NOT NULL,
  -- Nullable: rows backfilled below come from R2 objects that cannot be
  -- inspected from D1, so legacy entries carry no type/size. The admin grid
  -- renders those without the metadata rather than showing zeros.
  mime_type     TEXT,
  size_bytes    INTEGER,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
, width INTEGER, height INTEGER, public_id TEXT);

CREATE TABLE pages (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT    NOT NULL,
  slug          TEXT    NOT NULL UNIQUE,
  body_markdown TEXT    NOT NULL DEFAULT '',
  published     INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  -- Application-maintained: every update sets datetime('now') explicitly.
  updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
, layout TEXT NOT NULL DEFAULT 'standard', public_id TEXT);

CREATE TABLE page_media (
  page_id  INTEGER NOT NULL REFERENCES pages(id),
  media_id INTEGER NOT NULL REFERENCES media(id),
  PRIMARY KEY (page_id, media_id)
);

CREATE TABLE menu_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  location    TEXT    NOT NULL CHECK (location IN ('header', 'footer')),
  target_type TEXT    NOT NULL CHECK (
                target_type IN ('home', 'catalog', 'page', 'product', 'category')
              ),
  target_id   INTEGER,
  label       TEXT,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')), public_id TEXT,

  -- 'home' and 'catalog' have no row to point at; the other three are
  -- meaningless without one. Without this a 'product' item with a NULL target_id
  -- is representable and silently resolves to nothing.
  CHECK (
    (target_type IN ('home', 'catalog') AND target_id IS NULL) OR
    (target_type IN ('page', 'product', 'category') AND target_id IS NOT NULL)
  )
);

CREATE TABLE order_notifications (
  order_id INTEGER NOT NULL REFERENCES orders(id),
  kind TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_expires_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT,
  PRIMARY KEY (order_id, kind)
);

CREATE TABLE order_guest_access (
  order_public_id TEXT NOT NULL PRIMARY KEY,
  access_token    TEXT NOT NULL UNIQUE,
  generation      INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  rotated_at      TEXT
, hidden_at TEXT);

CREATE TABLE shipping_labels (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id),
  status TEXT NOT NULL,
  shipment_id TEXT NOT NULL,
  rate_id TEXT,
  transaction_id TEXT,
  provider TEXT,
  service TEXT,
  amount_cents INTEGER,
  tracking_number TEXT,
  label_url TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
, claim_token TEXT);

CREATE TABLE shipping_label_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  claim_token TEXT NOT NULL UNIQUE,
  outcome TEXT NOT NULL CHECK (
    outcome IN ('purchased', 'refunded', 'failed', 'force_discarded')
  ),
  shipment_id TEXT NOT NULL,
  rate_id TEXT,
  transaction_id TEXT,
  provider TEXT,
  service TEXT,
  amount_cents INTEGER,
  tracking_number TEXT,
  label_url TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  settled_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE order_item_ids (
  public_id TEXT NOT NULL PRIMARY KEY,
  order_public_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE order_inventory_exceptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  product_id INTEGER NOT NULL,
  variant_id INTEGER,
  requested_qty INTEGER NOT NULL,
  consumed_qty INTEGER NOT NULL,
  shortfall_qty INTEGER NOT NULL,
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE product_metafields (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_kind TEXT    NOT NULL,
  resource_id   INTEGER NOT NULL,
  namespace     TEXT    NOT NULL,
  key           TEXT    NOT NULL,
  value_json    TEXT    NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (resource_kind, resource_id, namespace, key)
);

CREATE TABLE customers (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id              TEXT UNIQUE,
  email                  TEXT    NOT NULL UNIQUE,
  first_name             TEXT,
  last_name              TEXT,
  phone                  TEXT,
  country_code           TEXT,            -- ISO 3166-1 alpha-2
  province_code          TEXT,            -- ISO 3166-2 subdivision (e.g. CA, NY)
  city                   TEXT,
  address1               TEXT,
  address2               TEXT,
  zip                    TEXT,
  company                TEXT,
  tags                   TEXT,            -- comma-separated
  note                   TEXT,
  accepts_email_marketing TEXT,           -- 'yes' | 'no' | NULL (unknown)
  email_marketing_opted_at TEXT,
  accepts_sms_marketing  TEXT,
  sms_marketing_opted_at TEXT,
  created_at             TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at             TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE url_aliases (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_kind TEXT NOT NULL,           -- 'product' | 'category' | 'page'
  resource_id   INTEGER,                 -- target row, NULL for external
  old_url       TEXT NOT NULL,
  new_url       TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (resource_kind, resource_id, old_url)
);

CREATE TABLE shopify_export_jobs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id     TEXT    NOT NULL UNIQUE,
  actor         TEXT    NOT NULL,        -- admin email or 'system'
  parts         TEXT    NOT NULL,        -- CSV of part names
  status        TEXT    NOT NULL DEFAULT 'pending',  -- pending | done | failed
  file_count    INTEGER,
  zip_key       TEXT,                    -- R2 key of the ZIP, NULL if failed
  zip_bytes     INTEGER,
  zip_sha256    TEXT,
  error         TEXT,
  started_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  finished_at   TEXT
);

CREATE TABLE checkout_notes (
  order_public_id TEXT PRIMARY KEY,
  note TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_products_slug ON products(slug);

CREATE INDEX idx_categories_parent ON categories(parent_id);

CREATE INDEX idx_pc_category ON product_categories(category_id);

CREATE UNIQUE INDEX idx_orders_public_id ON orders(public_id);

CREATE INDEX idx_product_images_product ON product_images(product_id, position);

CREATE INDEX idx_variants_product ON product_variants(product_id, position);

CREATE INDEX idx_extras_product ON product_extras(product_id, position);

CREATE INDEX idx_checkout_reservations_expiry
  ON checkout_reservations(payment_method, status, expires_at);

CREATE INDEX idx_orders_created
ON orders(created_at DESC);

CREATE INDEX idx_orders_email_created
ON orders(email, created_at DESC);

CREATE INDEX idx_products_active_created
ON products(active, created_at DESC);

CREATE UNIQUE INDEX refunds_provider_refund
  ON refunds (provider, provider_refund_id)
  WHERE provider_refund_id IS NOT NULL;

CREATE UNIQUE INDEX refunds_provider_event
  ON refunds (provider, provider_event_id)
  WHERE provider_event_id IS NOT NULL;

CREATE INDEX refunds_order_created ON refunds (order_id, created_at DESC);

CREATE INDEX refund_sync_events_status
  ON refund_sync_events (status, created_at);

CREATE INDEX refund_sync_events_payment
  ON refund_sync_events (provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;

CREATE INDEX orders_provider_payment
  ON orders (provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;

CREATE INDEX media_created
  ON media (created_at DESC, id DESC);

CREATE INDEX pages_published_title
  ON pages (published, title COLLATE NOCASE);

CREATE INDEX page_media_media
  ON page_media (media_id, page_id);

CREATE INDEX idx_menu_items_location ON menu_items(location, position, id);

CREATE UNIQUE INDEX idx_menu_items_singleton
  ON menu_items(location, target_type)
  WHERE target_type IN ('home', 'catalog');

CREATE INDEX idx_order_notifications_unsent
  ON order_notifications (state, lease_expires_at, created_at);

CREATE UNIQUE INDEX idx_products_public_id         ON products(public_id)         WHERE public_id IS NOT NULL;

CREATE UNIQUE INDEX idx_product_variants_public_id ON product_variants(public_id) WHERE public_id IS NOT NULL;

CREATE UNIQUE INDEX idx_product_extras_public_id   ON product_extras(public_id)   WHERE public_id IS NOT NULL;

CREATE UNIQUE INDEX idx_categories_public_id       ON categories(public_id)       WHERE public_id IS NOT NULL;

CREATE UNIQUE INDEX idx_pages_public_id            ON pages(public_id)            WHERE public_id IS NOT NULL;

CREATE UNIQUE INDEX idx_media_public_id            ON media(public_id)            WHERE public_id IS NOT NULL;

CREATE UNIQUE INDEX idx_product_images_public_id   ON product_images(public_id)   WHERE public_id IS NOT NULL;

CREATE UNIQUE INDEX idx_menu_items_public_id       ON menu_items(public_id)       WHERE public_id IS NOT NULL;

CREATE INDEX idx_shipping_label_attempts_order
  ON shipping_label_attempts(order_id, settled_at DESC, id DESC);

CREATE UNIQUE INDEX idx_order_items_public_id
  ON order_items(public_id) WHERE public_id IS NOT NULL;

CREATE INDEX idx_order_item_ids_order
  ON order_item_ids(order_public_id);

CREATE INDEX idx_inventory_exceptions_unresolved
  ON order_inventory_exceptions(resolved_at, created_at);

CREATE INDEX idx_metafields_resource
  ON product_metafields (resource_kind, resource_id);

CREATE INDEX idx_customers_email ON customers(email);

CREATE INDEX idx_customers_public_id ON customers(public_id) WHERE public_id IS NOT NULL;

CREATE INDEX idx_url_aliases_resource ON url_aliases (resource_kind, resource_id);

CREATE INDEX idx_export_jobs_started ON shopify_export_jobs(started_at DESC);

CREATE UNIQUE INDEX idx_export_jobs_public_id ON shopify_export_jobs(public_id) WHERE public_id IS NOT NULL;

CREATE TRIGGER trg_order_item_public_id_insert
BEFORE INSERT ON order_items
WHEN NEW.public_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'order item public ID belongs to another order')
   WHERE EXISTS (
     SELECT 1 FROM order_item_ids i
     JOIN orders o ON o.id = NEW.order_id
     WHERE i.public_id = NEW.public_id AND i.order_public_id <> o.public_id
   );
  INSERT OR IGNORE INTO order_item_ids (public_id, order_public_id)
    SELECT NEW.public_id, public_id FROM orders WHERE id = NEW.order_id;
END;

CREATE TRIGGER trg_order_item_public_id_update
BEFORE UPDATE OF public_id ON order_items
WHEN NEW.public_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'order item public ID belongs to another order')
   WHERE EXISTS (
     SELECT 1 FROM order_item_ids i
     JOIN orders o ON o.id = NEW.order_id
     WHERE i.public_id = NEW.public_id AND i.order_public_id <> o.public_id
   );
  INSERT OR IGNORE INTO order_item_ids (public_id, order_public_id)
    SELECT NEW.public_id, public_id FROM orders WHERE id = NEW.order_id;
END;

-- FTS5 external-content sync triggers (kept in step with products).
CREATE TRIGGER products_fts_ai AFTER INSERT ON products BEGIN
  INSERT INTO products_fts(rowid, name, description)
    VALUES (new.id, new.name, new.description);
END;

CREATE TRIGGER products_fts_ad AFTER DELETE ON products BEGIN
  INSERT INTO products_fts(products_fts, rowid, name, description)
    VALUES ('delete', old.id, old.name, old.description);
END;

CREATE TRIGGER products_fts_au AFTER UPDATE ON products BEGIN
  INSERT INTO products_fts(products_fts, rowid, name, description)
    VALUES ('delete', old.id, old.name, old.description);
  INSERT INTO products_fts(rowid, name, description)
    VALUES (new.id, new.name, new.description);
END;
