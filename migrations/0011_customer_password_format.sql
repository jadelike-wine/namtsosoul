-- Keep the password hash, its per-account salt, and the algorithm version in
-- separate columns so the verifier can branch on the format and a future
-- migration can move md5-1 accounts to PBKDF2 or Argon2id.
ALTER TABLE customer_accounts ADD COLUMN password_salt TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_accounts ADD COLUMN password_algo TEXT NOT NULL DEFAULT 'md5-1';
