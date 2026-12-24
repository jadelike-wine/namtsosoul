import type { D1Database } from '@cloudflare/workers-types';
import { constantTimeEqual, md5Hex } from './md5';
import { hmacHex } from './token.ts';

export type CustomerCodePurpose = 'register' | 'reset';

/**
 * Stored next to each password hash so the verifier can reject unsupported
 * formats and a future migration can rehash to PBKDF2 or Argon2id.
 */
export const CUSTOMER_PASSWORD_ALGO = 'md5-1';
const PASSWORD_HEX_LENGTH = 32;
const PASSWORD_HASH_PATTERN = /^[a-f0-9]{32}$/;
export const CUSTOMER_PASSWORD_MIN = 6;
export const CUSTOMER_PASSWORD_MAX = 128;
export const CUSTOMER_CODE_LENGTH = 6;
const CODE_TTL = 10 * 60;
const CODE_COOLDOWN = 60;
const CODE_ATTEMPTS = 5;
const LOGIN_WINDOW = 15 * 60;
const LOGIN_ATTEMPTS = 10;

export type CustomerPasswordRecord = {
  password_hash: string;
  password_salt: string;
  password_algo: string;
};
type CustomerAccount = CustomerPasswordRecord & { session_version: string };
type EmailCode = { id: string; digest: string };
const now = () => Math.floor(Date.now() / 1000);

export function normalizeCustomerEmail(email: string): string | null {
  const address = email.trim().toLowerCase();
  return address.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null;
}

export function validCustomerPassword(password: string): boolean {
  const length = [...password].length;
  return length >= CUSTOMER_PASSWORD_MIN && length <= CUSTOMER_PASSWORD_MAX &&
    /[a-zA-Z]/.test(password) && /[0-9]/.test(password);
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, '0')).join('');
}

export function hashCustomerPassword(password: string): CustomerPasswordRecord {
  return {
    password_hash: md5Hex(password),
    password_salt: randomHex(16),
    password_algo: CUSTOMER_PASSWORD_ALGO,
  };
}

/**
 * Constant-time verification for a stored customer credential. Unknown or
 * malformed records still hash and compare against a fixed-width digest so
 * the verifier does not leak which accounts have usable passwords.
 */
export function verifyCustomerPasswordHash(
  password: string,
  record: CustomerPasswordRecord | null | undefined,
): boolean {
  const hash = record?.password_hash ?? '';
  const salt = record?.password_salt ?? '';
  const supported = record?.password_algo === CUSTOMER_PASSWORD_ALGO;
  const wellFormed = PASSWORD_HASH_PATTERN.test(hash) &&
    salt.length === PASSWORD_HEX_LENGTH && /^[a-f0-9]{32}$/.test(salt);
  const expected = supported && wellFormed ? hash : '0'.repeat(PASSWORD_HEX_LENGTH);
  const actual = md5Hex(password);
  const matches = constantTimeEqual(actual, expected);
  return supported && wellFormed && matches;
}

function getCustomerAccount(db: D1Database, email: string): Promise<CustomerAccount | null> {
  return db
    .prepare('SELECT password_hash, password_salt, password_algo, session_version FROM customer_accounts WHERE email = ?')
    .bind(email)
    .first<CustomerAccount>();
}

const loginKey = (secret: string, email: string) => hmacHex(secret, `customer-login:${email}`);
const codeDigest = (secret: string, id: string, code: string) =>
  hmacHex(secret, `customer-email-code:${id}:${code}`);

export async function verifyCustomerPassword(
  db: D1Database,
  secret: string,
  email: string,
  password: string,
): Promise<string | null> {
  if (!password || [...password].length > CUSTOMER_PASSWORD_MAX) return null;
  const timestamp = now();
  const key = await loginKey(secret, email);
  const limit = await db.prepare(`
    INSERT INTO customer_login_limits (email_key, expires_at, attempts)
    VALUES (?1, ?2, 1)
    ON CONFLICT(email_key) DO UPDATE SET
      attempts = CASE WHEN expires_at <= ?3 THEN 1 ELSE attempts + 1 END,
      expires_at = CASE WHEN expires_at <= ?3 THEN excluded.expires_at ELSE expires_at END
    WHERE expires_at <= ?3 OR attempts < ?4
    RETURNING attempts
  `).bind(key, timestamp + LOGIN_WINDOW, timestamp, LOGIN_ATTEMPTS).first();
  if (!limit) return null;

  const account = await getCustomerAccount(db, email);
  // Verify even for an unknown address so account existence is not observable.
  const matches = verifyCustomerPasswordHash(password, account);
  if (!account || !matches) return null;
  await db.prepare('DELETE FROM customer_login_limits WHERE email_key = ?').bind(key).run();
  return account.session_version;
}

function randomCode(): string {
  let code = '';
  const limit = 0x1_0000_0000 - (0x1_0000_0000 % 10);
  const random = new Uint32Array(1);
  for (let i = 0; i < CUSTOMER_CODE_LENGTH; i++) {
    let digit: number;
    do {
      crypto.getRandomValues(random);
      digit = random[0] % 10;
    } while (random[0] >= limit);
    code += String(digit);
  }
  return code;
}

export async function issueCustomerCode(
  db: D1Database,
  secret: string,
  email: string,
  purpose: CustomerCodePurpose,
): Promise<string | null> {
  const timestamp = now();
  const id = crypto.randomUUID();
  const code = randomCode();
  const digest = await codeDigest(secret, id, code);
  const row = await db.prepare(`
    INSERT INTO customer_email_codes (email, purpose, id, digest, sent_at, expires_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6
    WHERE EXISTS (SELECT 1 FROM customer_accounts WHERE email = ?1) = ?7
    ON CONFLICT(email, purpose) DO UPDATE SET
      id = excluded.id, digest = excluded.digest, sent_at = excluded.sent_at,
      expires_at = excluded.expires_at, attempts = 0
    WHERE sent_at <= ?8
    RETURNING id
  `).bind(email, purpose, id, digest, timestamp, timestamp + CODE_TTL, Number(purpose === 'reset'),
    timestamp - CODE_COOLDOWN).first();
  return row ? code : null;
}

export async function saveCustomerPassword(
  db: D1Database,
  secret: string,
  email: string,
  purpose: CustomerCodePurpose,
  code: string,
  password: string,
): Promise<boolean> {
  if (!validCustomerPassword(password) ||
    code.length !== CUSTOMER_CODE_LENGTH || !/^\d+$/.test(code)) return false;

  // Reserve a guess before comparison, including under concurrent submissions.
  const challenge = await db.prepare(`
    UPDATE customer_email_codes SET attempts = attempts + 1
    WHERE email = ? AND purpose = ? AND expires_at > ? AND attempts < ?
    RETURNING id, digest
  `).bind(email, purpose, now(), CODE_ATTEMPTS).first<EmailCode>();
  if (!challenge || !constantTimeEqual(challenge.digest, await codeDigest(secret, challenge.id, code))) return false;

  const { password_hash: passwordHash, password_salt: passwordSalt, password_algo: passwordAlgo } =
    hashCustomerPassword(password);
  const version = crypto.randomUUID();
  const timestamp = now();
  const validCode = `EXISTS (
    SELECT 1 FROM customer_email_codes WHERE email = ?1 AND purpose = ?2 AND id = ?3 AND expires_at > ?4
  )`;
  const mutation = purpose === 'register'
    ? `INSERT INTO customer_accounts (email, password_hash, password_salt, password_algo, session_version)
       SELECT ?1, ?5, ?6, ?7, ?8 WHERE ${validCode} ON CONFLICT(email) DO NOTHING`
    : `UPDATE customer_accounts
       SET password_hash = ?5, password_salt = ?6, password_algo = ?7, session_version = ?8
       WHERE email = ?1 AND ${validCode}`;
  // D1 batch is transactional. Recheck the exact code after hashing so a resend
  // or concurrent completion cannot apply the password twice.
  const [result] = await db.batch([
    db.prepare(mutation).bind(email, purpose, challenge.id, timestamp, passwordHash, passwordSalt, passwordAlgo, version),
    db.prepare(`DELETE FROM customer_login_limits WHERE email_key = ?5 AND ${validCode}`)
      .bind(email, purpose, challenge.id, timestamp, await loginKey(secret, email)),
    db.prepare('DELETE FROM customer_email_codes WHERE email = ? AND purpose = ? AND id = ?')
      .bind(email, purpose, challenge.id),
  ]);
  return result.meta.changes === 1;
}

export async function sweepCustomerAuth(db: D1Database): Promise<void> {
  const timestamp = now();
  await db.batch([
    db.prepare(`DELETE FROM customer_email_codes WHERE rowid IN (
      SELECT rowid FROM customer_email_codes WHERE expires_at <= ? ORDER BY expires_at LIMIT 500
    )`).bind(timestamp),
    db.prepare(`DELETE FROM customer_login_limits WHERE rowid IN (
      SELECT rowid FROM customer_login_limits WHERE expires_at <= ? ORDER BY expires_at LIMIT 500
    )`).bind(timestamp),
  ]);
}
