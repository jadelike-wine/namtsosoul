CREATE TABLE IF NOT EXISTS customer_accounts (
  email TEXT PRIMARY KEY NOT NULL,
  password_hash TEXT NOT NULL,
  session_version TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_email_codes (
  email TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'reset')),
  id TEXT NOT NULL,
  digest TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (email, purpose)
);

CREATE INDEX IF NOT EXISTS customer_email_codes_expiry ON customer_email_codes (expires_at);

CREATE TABLE IF NOT EXISTS customer_login_limits (
  email_key TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS customer_login_limits_expiry ON customer_login_limits (expires_at);

CREATE INDEX IF NOT EXISTS orders_account_email_created
  ON orders (email COLLATE NOCASE, created_at DESC);
