/**
 * Dev-site gate: login page in front of the whole dev deployment.
 *
 * The dev hostname (`dev.*`) serves a full copy of the storefront for team
 * review and AI automation. `noindex` only asks search engines to stay away;
 * it does not stop crawlers or anyone who knows the hostname.
 *
 * Browsers get a real login page (no Basic Auth popup, so password managers
 * can autofill/save): unauthenticated HTML requests redirect to /dev-login,
 * a correct username/password sets an HttpOnly session cookie, and the
 * visitor is sent back to the page they asked for. The cookie carries only
 * an expiry plus an HMAC-SHA256 signature keyed by the DEV_SITE_PASSWORD
 * secret — never the password itself — so rotating the secret invalidates
 * every outstanding session.
 *
 * Automation compatibility: a request presenting correct Basic credentials
 * is still allowed (curl -u keeps working), but the gate never sends a
 * WWW-Authenticate header, so browsers never show the native popup.
 * Non-HTML requests (API, images, sitemap, robots) get a plain 401 instead
 * of an HTML redirect they cannot follow.
 *
 * Fail-closed: on a dev hostname with no DEV_SITE_PASSWORD secret configured,
 * every non-webhook request is locked out (503) rather than served publicly.
 * Production hostnames are never gated by this module.
 *
 * The exemptions are the signature-verified payment webhooks, whose senders
 * cannot log in, and read-only media images (`GET|HEAD /images/media/<key>`).
 * Media must be exempt or the dev storefront renders broken images: dev's
 * IMAGE_BASE_URL points at its own /images route, and Cloudflare's
 * /cdn-cgi/image/ transform fetches that origin without the visitor's
 * session cookie, so a gated origin 401s/403s every transformed image. The
 * exposure is bounded: keys are 80-bit random hex (see media/upload), the
 * same objects are already public on production's image domain, and the
 * exemption is a single path segment with a media extension — the bucket's
 * private prefixes (`deliverables/`, `shopify-exports/`) are not under
 * `media/` and their extensions are not whitelisted, so they stay gated.
 * Everything else — storefront, catalog API, sitemap, robots.txt, admin —
 * sits behind the gate; admin then still runs its own login behind it (two
 * layers). `_astro/*` static assets are served by the assets layer before
 * the Worker runs and remain fetchable by exact URL; they contain no data.
 *
 * Brute-force posture: form posts share the AUTH_RATE_LIMITER edge counter
 * (10/60s/IP, wired in worker.ts — the gate runs before Astro middleware,
 * so the middleware bucket cannot see these requests), a wrong Basic
 * credential waits the same 500ms as a wrong form post, and login
 * success/failure/rate-limit events are structured-logged (never the
 * password or session token) so guessing is at least visible.
 */

import type { RateLimit } from '@cloudflare/workers-types';
import { checkRateLimit } from './rateLimit';
import { maskLogPath } from '../http/logPath';

/** Fixed login username; the shared secret is the password. */
export const DEV_GATE_USERNAME = 'team';
export const DEV_LOGIN_PATH = '/dev-login';
export const DEV_LOGOUT_PATH = '/dev-logout';
export const DEV_GATE_COOKIE = 'dev_gate_session';

/** Session lifetime: a week, so the team is not re-logging in daily. */
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
/** Small fixed delay on failed logins to blunt password guessing. */
const FAILED_LOGIN_DELAY_MS = 500;

const WEBHOOK_EXEMPT = (pathname: string): boolean =>
  pathname === '/api/webhook' ||
  pathname.startsWith('/api/webhook/') ||
  pathname === '/api/paypal/webhook';

/**
 * CSP violation reports are sent by the browser without credentials
 * (Reporting API delivery does not carry the gate cookie reliably), so
 * gating this exact POST would blind dev collection. The endpoint is a
 * capped, rate-limited, log-only sink — same trust shape as a webhook.
 */
const cspReportExempt = (request: Request, pathname: string): boolean =>
  request.method === 'POST' && pathname === '/api/csp-report';

/**
 * Read-only catalog image under a public prefix: `media/` uploads are
 * exactly one segment; seeded style/gallery images live nested under
 * `products/<slug>/`. No `..`, no percent-encoding tricks (`%` is outside
 * the charset), ending in an extension the upload pipeline can store, plus
 * the legacy avif/jpeg spellings the fallback proxy also whitelists.
 * Anything else under /images/ (deliverables, export zips, svg, …) stays
 * gated. Mirrors isPublicImageKey in features/media/fallback.ts.
 */
const PUBLIC_MEDIA_PATH =
  /^\/images\/(?:media\/[A-Za-z0-9][A-Za-z0-9._-]*|products\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)+[A-Za-z0-9][A-Za-z0-9._-]*)\.(?:jpg|jpeg|png|webp|gif|avif|mp4)$/i;

function publicMediaExempt(request: Request, pathname: string): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  if (pathname.includes('..')) return false;
  return PUBLIC_MEDIA_PATH.test(pathname);
}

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

function credentialsOk(username: string, password: string, secret: string): boolean {
  const usernameOk = timingSafeEqual(username, DEV_GATE_USERNAME);
  const passwordOk = timingSafeEqual(password, secret);
  return usernameOk && passwordOk;
}

/**
 * Only same-site relative paths may be used as the post-login destination:
 * no absolute URLs, no protocol-relative `//host`, no backslash tricks, and
 * never back to the login page itself (would loop).
 */
export function sanitizeReturnTo(raw: string | null | undefined): string {
  if (!raw) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/';
  if (raw === DEV_LOGIN_PATH || raw.startsWith(`${DEV_LOGIN_PATH}?`) || raw.startsWith(`${DEV_LOGIN_PATH}/`)) {
    return '/';
  }
  return raw;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function signSession(expiresAt: number, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`dev-gate-session:${expiresAt}`),
  );
  return `v1.${expiresAt}.${base64Url(new Uint8Array(signature))}`;
}

async function sessionValid(token: string | null, secret: string, nowSeconds: number): Promise<boolean> {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const expiresAt = Number(parts[1]);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowSeconds) return false;
  const expected = await signSession(expiresAt, secret);
  return timingSafeEqual(token, expected);
}

function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/** HTML page navigations get the login redirect; everything else a plain 401. */
function wantsHtml(request: Request, pathname: string): boolean {
  if (pathname.startsWith('/api/')) return false;
  if (/\.[a-z0-9]{2,5}$/i.test(pathname)) return false; // robots.txt, sitemap.xml, images, manifest…
  const accept = request.headers.get('accept') ?? '';
  if (accept.includes('application/json') && !accept.includes('text/html')) return false;
  return true;
}

const GATE_HEADERS = {
  'x-robots-tag': 'noindex, nofollow',
  'cache-control': 'no-store',
} as const;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function loginPage(returnTo: string, error: false | 'credentials' | 'rate'): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Dev Login · Kailash Origin</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: #282828; color: #f6f0e6;
    font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  main { width: min(22rem, calc(100vw - 2rem)); padding: 2rem 1.75rem;
    background: #322d28; border: 1px solid #766958; border-radius: 0.75rem; }
  h1 { margin: 0 0 0.25rem; font-size: 1.25rem; font-weight: 600; letter-spacing: 0.04em; }
  p.sub { margin: 0 0 1.5rem; color: #c9bda6; font-size: 0.875rem; }
  label { display: block; margin-bottom: 1rem; font-size: 0.875rem; }
  input { display: block; width: 100%; box-sizing: border-box; margin-top: 0.375rem;
    padding: 0.625rem 0.75rem; border: 1px solid #766958; border-radius: 0.375rem;
    background: #282828; color: #f6f0e6; font-size: 1rem; }
  input:focus-visible { outline: 2px solid #d2a668; outline-offset: 1px; }
  button { width: 100%; padding: 0.75rem; border: 0; border-radius: 0.375rem;
    background: #d2a668; color: #282828; font-size: 1rem; font-weight: 600; cursor: pointer; }
  button:hover { filter: brightness(1.08); }
  p.error { margin: 0 0 1rem; padding: 0.625rem 0.75rem; border: 1px solid #b3543f;
    border-radius: 0.375rem; color: #f0b8a8; font-size: 0.875rem; }
</style>
</head>
<body>
<main>
  <h1>Kailash Origin · Dev</h1>
  <p class="sub">Team access only · 团队内部访问</p>
  ${error === 'credentials' ? '<p class="error" role="alert">Incorrect username or password. 用户名或密码不正确。</p>' : ''}
  ${error === 'rate' ? '<p class="error" role="alert">Too many attempts. Try again in a minute. 尝试次数过多，请一分钟后重试。</p>' : ''}
  <form method="post" action="${DEV_LOGIN_PATH}">
    <input type="hidden" name="returnTo" value="${escapeHtml(returnTo)}">
    <label>Username 用户名
      <input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus>
    </label>
    <label>Password 密码
      <input name="password" type="password" autocomplete="current-password" required>
    </label>
    <button type="submit">Log in 登录</button>
  </form>
</main>
</body>
</html>`;
  return new Response(html, {
    status: error === 'rate' ? 429 : error ? 401 : 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      ...(error === 'rate' ? { 'retry-after': '60' } : {}),
      ...GATE_HEADERS,
    },
  });
}

function redirect(location: string, extraHeaders: Record<string, string> = {}): Response {
  return new Response(null, {
    status: 302,
    headers: { location, ...GATE_HEADERS, ...extraHeaders },
  });
}

function sessionCookie(token: string): string {
  return `${DEV_GATE_COOKIE}=${token}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}

const CLEAR_COOKIE = `${DEV_GATE_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

/** Structured gate event log; never includes credentials or tokens. */
function logGateEvent(event: string, request: Request, pathname: string, method: string): void {
  const line = JSON.stringify({
    event,
    ip: request.headers.get('cf-connecting-ip')?.trim() || 'unknown-client',
    path: maskLogPath(pathname),
    method,
  });
  if (event.endsWith('_succeeded')) console.info(line);
  else console.warn(line);
}

async function failedDelay(options: { failedLoginDelayMs?: number }): Promise<void> {
  const delay = options.failedLoginDelayMs ?? FAILED_LOGIN_DELAY_MS;
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
}

/**
 * Returns a Response when the gate handles the request itself (login page,
 * logout, redirect, 401, 503), or null to let the request continue into the
 * app. Production hostnames, signature-verified webhooks, and read-only
 * media images (see PUBLIC_MEDIA_PATH) always continue.
 */
export async function handleDevGate(
  request: Request,
  secret: string | undefined,
  options: { failedLoginDelayMs?: number; nowSeconds?: number; limiter?: RateLimit } = {},
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.hostname.startsWith('dev.')) return null;
  if (WEBHOOK_EXEMPT(url.pathname)) return null;
  if (!secret) {
    return new Response('Dev site locked: DEV_SITE_PASSWORD secret is not configured.', {
      status: 503,
      headers: { 'content-type': 'text/plain; charset=utf-8', ...GATE_HEADERS },
    });
  }
  // After the fail-closed check on purpose: a dev deployment with no secret
  // configured serves nothing at all, images included.
  if (publicMediaExempt(request, url.pathname)) return null;
  if (cspReportExempt(request, url.pathname)) return null;

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const basic = parseBasicCredentials(request.headers.get('authorization'));
  const basicOk = basic !== null && credentialsOk(basic.username, basic.password, secret);
  const authenticated =
    basicOk || (await sessionValid(cookieValue(request, DEV_GATE_COOKIE), secret, nowSeconds));
  // A presented-but-wrong Basic credential is a guessing attempt on the
  // fastest channel: same delay + log as a wrong form post. (No credential
  // at all is just an anonymous visit and is neither delayed nor logged.)
  if (basic !== null && !basicOk && !authenticated && url.pathname !== DEV_LOGOUT_PATH) {
    logGateEvent('dev_gate_basic_failed', request, url.pathname, 'basic');
    await failedDelay(options);
  }

  if (url.pathname === DEV_LOGOUT_PATH) {
    return redirect(DEV_LOGIN_PATH, { 'set-cookie': CLEAR_COOKIE });
  }

  if (url.pathname === DEV_LOGIN_PATH) {
    const returnTo = sanitizeReturnTo(url.searchParams.get('returnTo'));
    if (request.method === 'GET' || request.method === 'HEAD') {
      return authenticated ? redirect(returnTo) : loginPage(returnTo, false);
    }
    if (request.method === 'POST') {
      // Same-origin check: a cross-site form must not be able to log a
      // victim's browser into the dev site (login CSRF).
      const origin = request.headers.get('origin');
      if (origin && origin !== url.origin) {
        return new Response('Forbidden.', {
          status: 403,
          headers: { 'content-type': 'text/plain; charset=utf-8', ...GATE_HEADERS },
        });
      }
      // Share the auth edge counter with /admin/login. Fail open on a
      // limiter outage, matching middleware: a broken binding must not
      // lock the team out of dev (the 500ms delay still applies).
      let withinLimit = true;
      try {
        withinLimit = await checkRateLimit(options.limiter, request, DEV_LOGIN_PATH);
      } catch {
        withinLimit = true;
      }
      const form = await request.formData().catch(() => null);
      const username = String(form?.get('username') ?? '');
      const password = String(form?.get('password') ?? '');
      const destination = sanitizeReturnTo(String(form?.get('returnTo') ?? ''));
      if (!withinLimit) {
        logGateEvent('dev_gate_rate_limited', request, url.pathname, 'form');
        return loginPage(destination, 'rate');
      }
      if (!credentialsOk(username, password, secret)) {
        logGateEvent('dev_gate_login_failed', request, url.pathname, 'form');
        await failedDelay(options);
        return loginPage(destination, 'credentials');
      }
      logGateEvent('dev_gate_login_succeeded', request, url.pathname, 'form');
      const token = await signSession(nowSeconds + SESSION_TTL_SECONDS, secret);
      return redirect(destination, { 'set-cookie': sessionCookie(token) });
    }
    return new Response('Method not allowed.', {
      status: 405,
      headers: { 'content-type': 'text/plain; charset=utf-8', ...GATE_HEADERS },
    });
  }

  if (authenticated) return null;

  if (wantsHtml(request, url.pathname)) {
    const returnTo = sanitizeReturnTo(`${url.pathname}${url.search}`);
    return redirect(`${DEV_LOGIN_PATH}?returnTo=${encodeURIComponent(returnTo)}`);
  }
  return new Response('Authentication required.', {
    status: 401,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...GATE_HEADERS },
  });
}
