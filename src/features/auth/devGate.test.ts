import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEV_GATE_COOKIE, handleDevGate, sanitizeReturnTo } from './devGate';

const SECRET = 's3cret';
const NOW = 1_800_000_000;
const opts = { failedLoginDelayMs: 0, nowSeconds: NOW };

const basic = (username: string, password: string) =>
  `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;

const req = (path: string, init: RequestInit = {}, host = 'dev.kailashorigin.com') =>
  new Request(`https://${host}${path}`, init);

const login = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
  req('/dev-login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields).toString(),
  });

async function sessionCookie(): Promise<string> {
  const res = await handleDevGate(login({ username: 'team', password: SECRET, returnTo: '/' }), SECRET, opts);
  const setCookie = res?.headers.get('set-cookie') ?? '';
  return setCookie.split(';')[0];
}

describe('handleDevGate', () => {
  it('never gates production hostnames', async () => {
    expect(await handleDevGate(req('/', {}, 'kailashorigin.com'), undefined, opts)).toBeNull();
    expect(await handleDevGate(req('/dev-login', {}, 'www.kailashorigin.com'), SECRET, opts)).toBeNull();
  });

  it('fails closed on dev when the secret is not configured', async () => {
    for (const secret of [undefined, '']) {
      const res = await handleDevGate(req('/'), secret, opts);
      expect(res?.status).toBe(503);
    }
    const res = await handleDevGate(req('/', { headers: { authorization: basic('team', 'anything') } }), undefined, opts);
    expect(res?.status).toBe(503);
  });

  it('redirects unauthenticated HTML requests to the login page with returnTo', async () => {
    const res = await handleDevGate(req('/products/foo?x=1'), SECRET, opts);
    expect(res?.status).toBe(302);
    expect(res?.headers.get('location')).toBe('/dev-login?returnTo=%2Fproducts%2Ffoo%3Fx%3D1');
    expect(res?.headers.get('www-authenticate')).toBeNull();
  });

  it('answers non-HTML requests with a plain 401 and no popup header', async () => {
    for (const path of ['/api/products', '/robots.txt', '/sitemap.xml', '/images/foo.png']) {
      const res = await handleDevGate(req(path), SECRET, opts);
      expect(res?.status, path).toBe(401);
      expect(res?.headers.get('www-authenticate'), path).toBeNull();
      expect(res?.headers.get('location'), path).toBeNull();
    }
    const json = await handleDevGate(req('/cart', { headers: { accept: 'application/json' } }), SECRET, opts);
    expect(json?.status).toBe(401);
  });

  it('serves the login form with autofill-friendly autocomplete', async () => {
    const res = await handleDevGate(req('/dev-login?returnTo=%2Fcart'), SECRET, opts);
    expect(res?.status).toBe(200);
    const html = await res?.text();
    expect(html).toContain('autocomplete="username"');
    expect(html).toContain('autocomplete="current-password"');
    expect(html).toContain('value="/cart"');
  });

  it('rejects wrong credentials without setting a cookie or leaking which field failed', async () => {
    for (const fields of [
      { username: 'team', password: 'wrong' },
      { username: 'admin', password: SECRET },
    ]) {
      const res = await handleDevGate(login({ ...fields, returnTo: '/' }), SECRET, opts);
      expect(res?.status).toBe(401);
      expect(res?.headers.get('set-cookie')).toBeNull();
      expect(await res?.text()).toContain('Incorrect username or password');
    }
  });

  it('logs in with an HttpOnly session cookie and returns to the original page', async () => {
    const res = await handleDevGate(
      login({ username: 'team', password: SECRET, returnTo: '/products/foo' }),
      SECRET,
      opts,
    );
    expect(res?.status).toBe(302);
    expect(res?.headers.get('location')).toBe('/products/foo');
    const setCookie = res?.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${DEV_GATE_COOKIE}=v1.`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).not.toContain(SECRET);
  });

  it('accepts the session cookie, rejects tampered and expired ones', async () => {
    const cookie = await sessionCookie();
    expect(await handleDevGate(req('/', { headers: { cookie } }), SECRET, opts)).toBeNull();
    // Already logged in: login page bounces to returnTo.
    const bounce = await handleDevGate(req('/dev-login?returnTo=%2Fcart', { headers: { cookie } }), SECRET, opts);
    expect(bounce?.headers.get('location')).toBe('/cart');

    const tampered = `${cookie.slice(0, -2)}xx`;
    expect((await handleDevGate(req('/api/products', { headers: { cookie: tampered } }), SECRET, opts))?.status).toBe(401);
    // Same cookie after the 7-day lifetime: expired.
    const later = { ...opts, nowSeconds: NOW + 8 * 24 * 60 * 60 };
    expect((await handleDevGate(req('/api/products', { headers: { cookie } }), SECRET, later))?.status).toBe(401);
    // Rotating the secret invalidates outstanding sessions.
    expect((await handleDevGate(req('/api/products', { headers: { cookie } }), 'rotated', opts))?.status).toBe(401);
  });

  it('still allows correct Basic credentials for automation', async () => {
    expect(
      await handleDevGate(req('/api/products', { headers: { authorization: basic('team', SECRET) } }), SECRET, opts),
    ).toBeNull();
    // Passwords may themselves contain colons.
    expect(
      await handleDevGate(req('/', { headers: { authorization: basic('team', 'a:b:c') } }), 'a:b:c', opts),
    ).toBeNull();
    // Wrong Basic on an HTML page goes to the login form, never a popup.
    const res = await handleDevGate(req('/', { headers: { authorization: basic('team', 'wrong') } }), SECRET, opts);
    expect(res?.status).toBe(302);
    expect(res?.headers.get('www-authenticate')).toBeNull();
  });

  it('exempts signature-verified webhooks only', async () => {
    for (const path of ['/api/webhook', '/api/webhook/stripe', '/api/paypal/webhook']) {
      expect(await handleDevGate(req(path, { method: 'POST' }), undefined, opts), path).toBeNull();
    }
    expect((await handleDevGate(req('/api/webhooks'), SECRET, opts))?.status).toBe(401);
    expect((await handleDevGate(req('/api/paypal/checkout'), SECRET, opts))?.status).toBe(401);
  });

  it('exempts only POST /api/csp-report (browser reports carry no gate cookie)', async () => {
    expect(await handleDevGate(req('/api/csp-report', { method: 'POST' }), SECRET, opts)).toBeNull();
    expect((await handleDevGate(req('/api/csp-report'), SECRET, opts))?.status).toBe(401);
    // Fail-closed still wins when no secret is configured.
    expect((await handleDevGate(req('/api/csp-report', { method: 'POST' }), undefined, opts))?.status).toBe(503);
  });

  it('exempts read-only media images so cdn-cgi transforms can fetch the origin', async () => {
    for (const path of [
      '/images/media/0123456789abcdef0123.webp',
      '/images/media/0123456789abcdef0123.jpg',
      '/images/media/0123456789abcdef0123.png',
      '/images/media/0123456789abcdef0123.gif',
      '/images/media/0123456789abcdef0123.avif',
      '/images/media/0123456789abcdef0123.mp4',
      // Seeded style/gallery images nested under products/<slug>/.
      '/images/products/fortune-harmony/ink-scroll-01-hero.avif',
      '/images/products/fortune-harmony/mountain-snow-04-on-wrist.avif',
    ]) {
      expect(await handleDevGate(req(path), SECRET, opts), path).toBeNull();
      expect(await handleDevGate(req(path, { method: 'HEAD' }), SECRET, opts), path).toBeNull();
    }
  });

  it('keeps everything outside read-only media gated', async () => {
    // Writes to a media path are not exempt.
    expect(
      (await handleDevGate(req('/images/media/0123456789abcdef0123.webp', { method: 'POST' }), SECRET, opts))?.status,
    ).toBe(401);
    for (const path of [
      // Private bucket prefixes sharing the /images route.
      '/images/deliverables/00000000-0000-4000-8000-000000000000/book.pdf',
      '/images/shopify-exports/exp_abc.zip',
      // Non-media extensions and nested/encoded traversal shapes.
      '/images/media/0123456789abcdef0123.svg',
      '/images/media/0123456789abcdef0123.pdf',
      '/images/media/nested/key.webp',
      '/images/products/fortune-harmony/notes.txt',
      '/images/products/../shopify-exports/exp_abc.zip',
      '/images/products/%2e%2e/shopify-exports/exp_abc.zip',
      '/images/media/..%2fdeliverables%2fbook.pdf',
      '/images/media/%2e%2e%2fdeliverables%2fbook.webp',
      '/images/media/.hidden.webp',
      '/images/0123456789abcdef0123.webp',
      '/images/media/',
      // Pages, API, and admin stay behind the login.
      '/api/products',
      '/admin',
    ]) {
      const res = await handleDevGate(req(path), SECRET, opts);
      expect(res, path).not.toBeNull();
      expect([401, 302], path).toContain(res?.status);
    }
    expect((await handleDevGate(req('/'), SECRET, opts))?.status).toBe(302);
  });

  it('still fails closed for media images when the secret is not configured', async () => {
    const res = await handleDevGate(req('/images/media/0123456789abcdef0123.webp'), undefined, opts);
    expect(res?.status).toBe(503);
  });

  it('rejects cross-origin login posts', async () => {
    const res = await handleDevGate(
      login({ username: 'team', password: SECRET, returnTo: '/' }, { origin: 'https://evil.example' }),
      SECRET,
      opts,
    );
    expect(res?.status).toBe(403);
    expect(res?.headers.get('set-cookie')).toBeNull();
  });

  it('rate-limits form posts through the shared auth limiter', async () => {
    const keys: string[] = [];
    const limiter = {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return { success: false };
      },
    };
    const res = await handleDevGate(
      login({ username: 'team', password: SECRET, returnTo: '/cart' }, { 'cf-connecting-ip': '203.0.113.9' }),
      SECRET,
      { ...opts, limiter: limiter as never },
    );
    expect(res?.status).toBe(429);
    expect(res?.headers.get('retry-after')).toBe('60');
    expect(res?.headers.get('set-cookie')).toBeNull();
    const html = await res?.text();
    expect(html).toContain('Too many attempts');
    expect(html).toContain('尝试次数过多');
    expect(html).toContain('value="/cart"');
    expect(keys).toEqual(['dev.kailashorigin.com:/dev-login:203.0.113.9']);
  });

  it('fails open when the limiter binding errors or is absent', async () => {
    const broken = { limit: async () => { throw new Error('binding down'); } };
    const res = await handleDevGate(
      login({ username: 'team', password: SECRET, returnTo: '/' }),
      SECRET,
      { ...opts, limiter: broken as never },
    );
    expect(res?.status).toBe(302);
  });

  it('delays and logs a wrong Basic credential, without the password', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const started = Date.now();
    const res = await handleDevGate(
      req('/order/some-token', { headers: { authorization: basic('team', 'wrong-guess') } }),
      SECRET,
      { nowSeconds: NOW, failedLoginDelayMs: 60 },
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
    expect(res?.status).toBe(302);
    const line = String(warn.mock.calls.at(-1)?.[0] ?? '');
    expect(line).toContain('dev_gate_basic_failed');
    expect(line).toContain('/order/[redacted]');
    expect(line).not.toContain('wrong-guess');
    expect(line).not.toContain(SECRET);
  });

  it('logs form login success and failure without credentials', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    await handleDevGate(login({ username: 'team', password: 'wrong-guess', returnTo: '/' }), SECRET, opts);
    await handleDevGate(login({ username: 'team', password: SECRET, returnTo: '/' }), SECRET, opts);
    const lines = [...warn.mock.calls, ...info.mock.calls].map((c) => String(c[0]));
    expect(lines.some((l) => l.includes('dev_gate_login_failed'))).toBe(true);
    expect(lines.some((l) => l.includes('dev_gate_login_succeeded'))).toBe(true);
    for (const line of lines) {
      expect(line).not.toContain('wrong-guess');
      expect(line).not.toContain(SECRET);
    }
  });

  it('logout clears the cookie and returns to the login page', async () => {
    const cookie = await sessionCookie();
    const res = await handleDevGate(req('/dev-logout', { headers: { cookie } }), SECRET, opts);
    expect(res?.status).toBe(302);
    expect(res?.headers.get('location')).toBe('/dev-login');
    expect(res?.headers.get('set-cookie')).toContain('Max-Age=0');
  });
});

describe('sanitizeReturnTo', () => {
  it('keeps same-site relative paths', () => {
    expect(sanitizeReturnTo('/products/foo?x=1')).toBe('/products/foo?x=1');
    expect(sanitizeReturnTo('/')).toBe('/');
  });

  it('rejects open-redirect shapes and the login page itself', () => {
    for (const raw of [null, undefined, '', 'https://evil.example', '//evil.example', '/\\evil.example', '/dev-login', '/dev-login?returnTo=/']) {
      expect(sanitizeReturnTo(raw), String(raw)).toBe('/');
    }
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
