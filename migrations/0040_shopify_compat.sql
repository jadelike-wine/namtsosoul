-- 0040: Shopify-migration-compatible fields (additive).
--
-- minshop is guest-checkout + derived-customer. To lower the cost of a future
-- move to Shopify, we add the handful of Shopify-native fields that minshop
-- does not yet store. Everything here is a plain ALTER / CREATE with a safe
-- default, so existing rows keep behaving exactly as they do today, and the
-- new columns can be filled in by the admin forms (or by import) at leisure.
--
-- Migrations are additive: no DROP, no rebuild. Existing data is untouched.
-- The new tables are read by the Shopify Migration Center (admin/shopify).

-- ── products: Shopify-native columns ─────────────────────────────────────
--
-- vendor / product_type: free-form labels. vendor defaults to the store name
-- at export time when NULL (so stores that never set it still import clean).
-- product_type is the "Type" column in a Shopify product CSV.
-- tags: comma-separated list, up to 250 (Shopify's limit) — kept as a plain
-- TEXT column so the app layer enforces the limit on write.
-- barcode: the primary barcode (EAN/UPC/GTIN/INTERNAL). The Shopify CSV
-- accepts up to 20 barcodes per variant; we store the primary one here and
-- expose the full list via metafields when more are needed.
-- compare_at_cents: the "compare-at" price in the product's currency, minor
-- units. NULL = no compare-at (a variant's compare-at can override).
-- cost_cents: merchant's cost basis in minor units. Not exposed on the
-- storefront; exported to Shopify's "Cost per item" column.

ALTER TABLE products ADD COLUMN vendor        TEXT;
ALTER TABLE products ADD COLUMN product_type   TEXT;
ALTER TABLE products ADD COLUMN tags           TEXT;
ALTER TABLE products ADD COLUMN barcode        TEXT;
ALTER TABLE products ADD COLUMN compare_at_cents INTEGER;
ALTER TABLE products ADD COLUMN cost_cents      INTEGER;

-- SEO fields. Both feed the product's on-page <title> / meta description.
-- Leaving them NULL lets the storefront fall back to name/description — same
-- behaviour as today.
ALTER TABLE products ADD COLUMN seo_title       TEXT;
ALTER TABLE products ADD COLUMN seo_description TEXT;

-- ── product_variants: per-variant overrides ─────────────────────────────
--
-- A variant's own compare-at / cost / barcode override the product-level
-- value when set. NULL = inherit. (Same "NULL means inherit" rule as 0030
-- weight_grams, so the app layer is the authority, not a DB constraint.)

ALTER TABLE product_variants ADD COLUMN compare_at_cents INTEGER;
ALTER TABLE product_variants ADD COLUMN cost_cents      INTEGER;
ALTER TABLE product_variants ADD COLUMN barcode         TEXT;

-- ── product_metafields: free-form key/value per resource ────────────────
--
-- Shopify's metafield system is namespaced and typed; minshop keeps it
-- simple: one row per (resource, namespace, key). The value is stored as
-- JSON so any of Shopify's metafield types can round-trip through here.
--
-- resource_kind: 'product' | 'variant' | 'category' | 'page' | 'customer' |
--                'order' — the row id refers to that resource's table.
--
-- The namespace+key pair is unique per resource, matching Shopify's own
-- identity rule for metafields.

CREATE TABLE IF NOT EXISTS product_metafields (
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
CREATE INDEX IF NOT EXISTS idx_metafields_resource
  ON product_metafields (resource_kind, resource_id);

-- ── customers: first-class customer record (additive) ───────────────────
--
-- Today minshop is guest-checkout and customers are derived from orders by
-- email. This table adds a persistent customer row so we can store:
--   - first/last name (from the shipping address of any order)
--   - phone
--   - tags + notes
--   - email/SMS marketing consent + timestamps (GDPR/CCPA audit)
--   - created/updated timestamps
--
-- `email` is the natural key and is UNIQUE, NOT NULL. Orders still point at
-- the email, not a customer FK, so checkout keeps working even if this
-- table is dropped (it is additive and unused by the storefront).
--
-- The migration is purely additive: existing orders keep working, the admin
-- "Customers" page can keep deriving from orders, and the Shopify Migration
-- Center reads this table for customer.csv.

CREATE TABLE IF NOT EXISTS customers (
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
CREATE INDEX IF NOT EXISTS idx_customers_email ON customers(email);
CREATE INDEX IF NOT EXISTS idx_customers_public_id ON customers(public_id) WHERE public_id IS NOT NULL;

-- ── url_aliases: stable legacy URL + 301 history ─────────────────────────
--
-- Records every URL that used to resolve to a resource but no longer does
-- (renamed slug, moved category, deleted page). The Shopify Migration Center
-- exports these as redirects.csv rows; at runtime /images/*, /pages/* etc.
-- keep serving the current canonical URL, so this is a record-keeping table
-- that only the migration tooling reads.
--
-- resource_kind + resource_id identify the target row (or NULL when the
-- target is a fixed URL such as the home page). old_url is the legacy
-- absolute-or-relative path; new_url is where it should now 301 to.
--
-- One (resource_kind, resource_id, old_url) row is unique.

CREATE TABLE IF NOT EXISTS url_aliases (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_kind TEXT NOT NULL,           -- 'product' | 'category' | 'page'
  resource_id   INTEGER,                 -- target row, NULL for external
  old_url       TEXT NOT NULL,
  new_url       TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (resource_kind, resource_id, old_url)
);
CREATE INDEX IF NOT EXISTS idx_url_aliases_resource ON url_aliases (resource_kind, resource_id);

-- ── shopify_export_jobs: audit trail of export activity ──────────────────
--
-- Every time the Migration Center exports data, one row records who did it,
-- when, which files, and where they were stored (R2 key + the signed URL's
-- expiry). Sensitive data (customer + order dumps) is gated behind the same
-- admin auth as every other /api/admin route; this table is the audit log
-- that a compliance reviewer can read later.
--
-- `parts` is a comma-separated list of the file kinds requested
-- (products, customers, orders, …), so a "one-click full export" is just
-- the whole list. The ZIP is stored at zip_key.

CREATE TABLE IF NOT EXISTS shopify_export_jobs (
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
CREATE INDEX IF NOT EXISTS idx_export_jobs_started ON shopify_export_jobs(started_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_export_jobs_public_id ON shopify_export_jobs(public_id) WHERE public_id IS NOT NULL;
