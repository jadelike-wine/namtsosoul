/**
 * Dev-site gate: HTTP Basic Auth in front of the whole dev deployment.
 *
 * The dev hostname (`dev.*`) serves a full copy of the storefront for team
 * review and AI automation. `noindex` only asks search engines to stay away;
 * it does not stop crawlers or anyone who knows the hostname. Basic Auth is
 * deliberate here: browsers prompt once and cache the credential, and
 * automation (curl, scripts, AI agents) just sends an Authorization header —
 * no email-OTP round trip like Cloudflare Access would require.
 *
 * Fail-closed: on a dev hostname with no DEV_SITE_PASSWORD secret configured,
 * every non-webhook request is locked out (503) rather than served publicly.
 * Production hostnames are never gated by this module.
 *
 * The only exemptions are the signature-verified payment webhooks, whose
 * senders cannot present Basic credentials. Everything else — storefront,
 * catalog API, sitemap, robots.txt, admin — sits behind the gate; admin then
 * still runs its own login behind it (two layers).
 */

export type DevGateDecision =
  | { action: 'allow' }
  | { action: 'unauthorized' }
  | { action: 'locked' };

/** Fixed Basic Auth username; the shared secret is the password. */
export const DEV_GATE_USERNAME = 'team';

const WEBHOOK_EXEMPT = (pathname: string): boolean =>
  pathname === '/api/webhook' ||
  pathname.startsWith('/api/webhook/') ||
  pathname === '/api/paypal/webhook';

/** Constant-time string comparison (length difference still folds into the result). */
function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  let diff = aBytes.length ^ bBytes.length;
  const length = Math.max(aBytes.length, bBytes.length);
  for (let i = 0; i < length; i += 1) {
    diff |= (aBytes[i % Math.max(aBytes.length, 1)] ?? 0) ^ (bBytes[i % Math.max(bBytes.length, 1)] ?? 0);
  }
  return diff === 0;
}

function parseBasicCredentials(authorization: string | null): { username: string; password: string } | null {
  if (!authorization) return null;
  const match = /^Basic\s+(.+)$/i.exec(authorization.trim());
  if (!match) return null;
  let decoded: string;
  try {
    decoded = atob(match[1]);
  } catch {
    return null;
  }
  const separator = decoded.indexOf(':');
  if (separator < 0) return null;
  return { username: decoded.slice(0, separator), password: decoded.slice(separator + 1) };
}

export function devGateDecision(input: {
  hostname: string;
  pathname: string;
  authorization: string | null;
  password: string | undefined;
}): DevGateDecision {
  if (!input.hostname.startsWith('dev.')) return { action: 'allow' };
  if (WEBHOOK_EXEMPT(input.pathname)) return { action: 'allow' };
  if (!input.password) return { action: 'locked' };

  const credentials = parseBasicCredentials(input.authorization);
  if (!credentials) return { action: 'unauthorized' };

  const usernameOk = timingSafeEqual(credentials.username, DEV_GATE_USERNAME);
  const passwordOk = timingSafeEqual(credentials.password, input.password);
  return usernameOk && passwordOk ? { action: 'allow' } : { action: 'unauthorized' };
}
