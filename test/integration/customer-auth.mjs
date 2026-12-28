import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { unstable_getMiniflareWorkerOptions } from 'wrangler';
import { encryptSecret } from '../../src/features/secrets/crypto.ts';
import { hmacHex } from '../../src/features/auth/token.ts';
import { repoRoot, seedCleanStore } from '../helpers/wrangler-admin.mjs';

const AUTH_SECRET = 'customer-auth-integration';
const SECRETS_KEK = 'customer-auth-integration-vault';
const EMAIL = 'guest@example.test';
const PASSWORD = 'first customer password 1';
const NEW_PASSWORD = 'new customer password 2';
const REGISTER = '/account/register';
const RESET = '/account/reset-password';
const LOGIN = '/account/login';
const md5 = (value) => createHash('md5').update(value).digest('hex');

const stateDir = await mkdtemp(path.join(tmpdir(), 'minshop-customer-auth.'));
let runtime;
try {
  await seedCleanStore(stateDir, 'integration-admin-password');
  const configPath = path.join(repoRoot, 'dist/server/wrangler.json');
  const { workerOptions, main, externalWorkers } = unstable_getMiniflareWorkerOptions(configPath);
  const moduleRoot = path.dirname(main);
  const chunks = (await readdir(path.join(moduleRoot, 'chunks'), { recursive: true }))
    .filter((file) => file.endsWith('.mjs'))
    .map((file) => path.join(moduleRoot, 'chunks', file));
  const modules = [main, path.join(moduleRoot, 'virtual_astro_middleware.mjs'), ...chunks]
    .map((file) => ({ type: 'ESModule', path: file }));
  const messages = [];
  runtime = new Miniflare(convertV4MiniflareOptions({
    resourcePersistencePath: path.join(stateDir, 'v3'),
    workers: [{
      ...workerOptions,
      modulesRules: undefined,
      modulesRoot: moduleRoot,
      modules,
      bindings: { ...workerOptions.bindings, AUTH_SECRET, SECRETS_KEK },
      outboundService: async (request) => {
        assert.equal(request.url, 'https://api.resend.com/emails');
        messages.push(await request.json());
        return Response.json({ id: 'test-email' });
      },
    }, ...externalWorkers],
  }));
  const db = await runtime.getD1Database('DB');
  const origin = (await runtime.ready).origin;
  const request = (route, fields, cookie) => fetch(origin + route, {
    redirect: 'manual',
    headers: { ...(cookie && { cookie }), ...(fields && { origin }) },
    ...(fields && { method: 'POST', body: new URLSearchParams(fields) }),
  });
  const redirect = async (response, location) => {
    assert.equal(response.status, 303, await response.clone().text());
    assert.equal(response.headers.get('location'), location);
    return response.headers.getSetCookie().find((header) => header.startsWith('customer_session='))?.split(';')[0];
  };
  const body = async (response, pattern) => {
    const html = await response.text();
    assert.equal(response.status, 200, html);
    assert.match(html, pattern);
  };
  const submitCode = (route, email, code, password) => request(route, {
    action: 'save', email, code, password, confirm_password: password,
  });
  const send = async (route, email) => {
    await body(await request(route, { action: 'send', email }), /name="code"/);
  };
  const inboxCode = async (email, subject, after = 0) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const message = messages.slice(after).find((item) => item.to[0] === email && item.subject.includes(subject));
      if (message) {
        const code = message.text.match(/^\d{6}$/m)?.[0];
        assert.ok(code);
        return code;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail(`No ${subject} email reached the mock inbox`);
  };

  await redirect(await request(LOGIN), '/');
  await body(await request('/cart'), /<h1[^>]*>/);
  const vaultEntry = await encryptSecret(SECRETS_KEK, 'test-resend-key');
  await db.batch([
    db.prepare("INSERT INTO settings (key, value) VALUES ('accounts_enabled', '1')"),
    db.prepare("INSERT INTO settings (key, value) VALUES ('enc:resend_api_key', ?)").bind(vaultEntry),
    db.prepare(`INSERT INTO orders (email, public_id, amount_total_cents, status)
      VALUES ('GUEST@example.test', 'ord_abcd123456', 1200, 'paid'),
             ('other@example.test', 'ord_4321abcd56', 1200, 'paid')`),
  ]);

  await body(await request(LOGIN), /autocomplete="current-password"/);
  await body(await request(REGISTER), /autocomplete="email"/);
  await body(await request(RESET), /Send verification code/);
  await send(RESET, 'unknown@example.test');
  await send(REGISTER, 'GUEST@example.test');
  const code = await inboxCode(EMAIL, 'Verify your email');
  assert.equal(messages.some((message) => message.to[0] === 'unknown@example.test'), false);

  await body(await submitCode(RESET, EMAIL, code, PASSWORD), /invalid or expired/);
  const wrongCode = code === '000000' ? '111111' : '000000';
  await body(await submitCode(REGISTER, EMAIL, wrongCode, PASSWORD), /invalid or expired/);
  const registrations = await Promise.all([
    submitCode(REGISTER, EMAIL, code, PASSWORD),
    submitCode(REGISTER, EMAIL, code, PASSWORD),
  ]);
  const created = registrations.find((response) => response.status === 303);
  assert.ok(created);
  await redirect(created, '/account/login?password=created');
  assert.equal(registrations.filter((response) => response.status === 303).length, 1);
  const stored = await db.prepare(
    'SELECT password_hash, password_salt, password_algo FROM customer_accounts WHERE email = ?',
  ).bind(EMAIL).first();
  assert.equal(stored.password_hash, md5(PASSWORD));
  assert.match(stored.password_salt, /^[a-f0-9]{32}$/);
  assert.equal(stored.password_algo, 'md5-1');
  assert.equal(await db.prepare('SELECT id FROM customer_email_codes WHERE email = ?').bind(EMAIL).first(), null);

  await body(await request(LOGIN, { email: EMAIL, password: NEW_PASSWORD }), /Could not sign in/);
  const cookie = await redirect(await request(LOGIN, { email: 'GUEST@example.test', password: PASSWORD }), '/account');
  assert.ok(cookie);
  const orders = await (await request('/account', undefined, cookie)).text();
  assert.match(orders, /abcd123456/);
  assert.doesNotMatch(orders, /4321abcd56/);

  await send(RESET, EMAIL);
  const resetCode = await inboxCode(EMAIL, 'Reset your password');
  const key = await hmacHex(AUTH_SECRET, `customer-login:${EMAIL}`);
  await db.prepare('INSERT INTO customer_login_limits (email_key, expires_at, attempts) VALUES (?, unixepoch() + 900, 10)')
    .bind(key).run();
  await body(await request(LOGIN, { email: EMAIL, password: PASSWORD }), /Could not sign in/);
  await redirect(await submitCode(RESET, EMAIL, resetCode, NEW_PASSWORD), '/account/login?password=reset');
  const resetStored = await db.prepare(
    'SELECT password_hash, password_salt, password_algo FROM customer_accounts WHERE email = ?',
  ).bind(EMAIL).first();
  assert.equal(resetStored.password_hash, md5(NEW_PASSWORD));
  assert.notEqual(resetStored.password_salt, stored.password_salt);
  assert.equal(resetStored.password_algo, 'md5-1');
  await redirect(await request('/account', undefined, cookie), '/account/login?returnTo=%2Faccount&notice=expired');
  await body(await submitCode(RESET, EMAIL, resetCode, PASSWORD), /invalid or expired/);
  await body(await request(LOGIN, { email: EMAIL, password: PASSWORD }), /Could not sign in/);
  const newCookie = await redirect(await request(LOGIN, { email: EMAIL, password: NEW_PASSWORD }), '/account');
  await body(await request('/account?tab=profile', undefined, newCookie), /guest@example\.test/);

  const sent = messages.length;
  await send(RESET, EMAIL);
  const expiredCode = await inboxCode(EMAIL, 'Reset your password', sent);
  await db.prepare('UPDATE customer_email_codes SET expires_at = 0 WHERE email = ?').bind(EMAIL).run();
  await body(await submitCode(RESET, EMAIL, expiredCode, PASSWORD), /invalid or expired/);
  console.log('Customer auth integration passed (verified registration, sign-in, historical orders, recovery, and session revocation).');
} finally {
  await runtime?.dispose();
  await rm(stateDir, { recursive: true, force: true });
}
