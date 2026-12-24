import { env } from 'cloudflare:workers';
import type { AstroCookies } from 'astro';
import { getConfig } from '../../config';
import { getStoreSettings, type StoreSettings } from '../settings/db';
import { getSecret } from '../secrets/store';
import { getEmailProvider } from '../email';
import type { EmailProvider } from '../email/provider';
import { customerCodeEmail } from '../email/customerCode';
import { issueCustomerCode, type CustomerCodePurpose } from './customerCredentials';
import { signToken, verifyToken } from './token';
import { TURNSTILE_FIELD, verifyConfiguredTurnstile } from './turnstile';

const SESSION_TTL = 30 * 24 * 3600;
const COOKIE = 'customer_session';

export async function customerAuthEmail(settings?: StoreSettings): Promise<EmailProvider | null> {
  const store = settings ?? (await getStoreSettings(env.DB));
  const enabled = store.accountsEnabled ?? getConfig().features.accounts;
  return enabled && env.AUTH_SECRET ? getEmailProvider(store) : null;
}

export async function sendCustomerCode(
  provider: EmailProvider,
  secret: string,
  email: string,
  purpose: CustomerCodePurpose,
  storeName: string,
  chinese: boolean,
): Promise<void> {
  const code = await issueCustomerCode(env.DB, secret, email, purpose);
  if (code) await provider.send(customerCodeEmail(email, code, purpose, storeName, chinese));
}

export async function verifyCustomerForm(
  form: FormData,
  settings: StoreSettings | undefined,
  request: Request,
): Promise<boolean> {
  const enabled = settings?.turnstileEnabled === true;
  const secret = enabled ? await getSecret(env.DB, 'turnstile_secret_key') : null;
  return verifyConfiguredTurnstile(
    enabled,
    form.get(TURNSTILE_FIELD)?.toString(),
    secret,
    request.headers.get('CF-Connecting-IP'),
  );
}

const sessionKey = (secret: string) => `customer-password-session:${secret}`;

export async function setCustomerSession(
  cookies: AstroCookies,
  email: string,
  version: string,
  secret: string,
  secure: boolean,
): Promise<void> {
  const token = await signToken(`${version}:${email}`, sessionKey(secret), SESSION_TTL, Date.now() / 1000);
  cookies.set(COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL,
  });
}

export function clearCustomerSession(cookies: AstroCookies): void {
  cookies.delete(COOKIE, { path: '/' });
}

export async function getCustomerEmail(cookies: AstroCookies): Promise<string | null> {
  const secret = env.AUTH_SECRET;
  if (!secret) return null;
  const token = await verifyToken(cookies.get(COOKIE)?.value, sessionKey(secret), Date.now() / 1000);
  if (!token) return null;
  const separator = token.indexOf(':');
  if (separator < 0) return null;
  const version = token.slice(0, separator);
  const email = token.slice(separator + 1);
  // A password reset replaces the version and revokes cookies on every device.
  return env.DB.prepare('SELECT email FROM customer_accounts WHERE email = ? AND session_version = ?')
    .bind(email, version).first<string>('email');
}
