import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { unstable_getMiniflareWorkerOptions } from 'wrangler';
import { adminCookie, repoRoot, seedCleanStore } from '../helpers/wrangler-admin.mjs';

const state = await mkdtemp(path.join(tmpdir(), 'minshop-paypal.'));
const apiOrigin = 'https://api-m.sandbox.paypal.com';
const bindings = {
  CANONICAL_ORIGIN: 'https://sandbox.example.test', CF_ACCESS_AUD: '', CF_ACCESS_TEAM_DOMAIN: '',
  AUTH_SECRET: 'paypal-integration-auth',
  PAYPAL_ENABLED: 'true', PAYPAL_MODE: 'sandbox', PAYPAL_SANDBOX_ISOLATED: 'true',
  PAYPAL_CLIENT_ID: 'fixture-client', PAYPAL_CLIENT_SECRET: 'fixture-secret',
  PAYPAL_WEBHOOK_ID: 'fixture-webhook', PAYPAL_MERCHANT_ID: 'FIXTUREMERCHANT',
};
const remote = new Map();
const requests = new Map();
let captures = 0;
let failCaptureResponse = false;
let pendingCapture = false;
let wrongCapture = false;
let declineCapture = false;
let runtime;

async function paypal(request) {
  const url = new URL(request.url);
  assert.equal(url.origin, apiOrigin);
  if (url.pathname === '/v1/oauth2/token') return Response.json({ access_token: 'fixture', expires_in: 3600 });
  assert.equal(request.headers.get('authorization'), 'Bearer fixture');
  if (url.pathname === '/v1/notifications/webhooks/fixture-webhook') {
    return Response.json({ url: 'https://sandbox.example.test/api/paypal/webhook', event_types: [{ name: '*' }] });
  }
  if (url.pathname === '/v1/notifications/verify-webhook-signature') {
    const body = await request.json();
    assert.equal(body.webhook_id, bindings.PAYPAL_WEBHOOK_ID);
    return Response.json({ verification_status: body.transmission_sig === 'valid-signature' ? 'SUCCESS' : 'FAILURE' });
  }
  const idempotency = request.headers.get('paypal-request-id');
  if (url.pathname === '/v2/checkout/orders') {
    assert.match(idempotency, /^ord_.*-create$/);
    if (requests.has(idempotency)) return Response.json(requests.get(idempotency));
    const body = await request.json();
    assert.equal(body.application_context.shipping_preference, 'SET_PROVIDED_ADDRESS');
    assert.equal(body.purchase_units[0].shipping.address.country_code, 'US');
    assert.equal(body.purchase_units[0].payee.merchant_id, bindings.PAYPAL_MERCHANT_ID);
    const order = { ...body, id: `ORDER-${remote.size + 1}`, status: 'CREATED' };
    remote.set(order.id, order);
    requests.set(idempotency, order);
    return Response.json(order);
  }
  const order = remote.get(url.pathname.split('/')[4]);
  assert.ok(order);
  if (request.method === 'GET') return Response.json(order);
  assert.match(idempotency, /^ord_.*-capture$/);
  if (declineCapture) return Response.json({ details: [{ issue: 'INSTRUMENT_DECLINED' }] }, { status: 422 });
  if (!requests.has(idempotency)) {
    captures++;
    const amount = { ...order.purchase_units[0].amount };
    if (wrongCapture) amount.currency_code = 'EUR';
    order.purchase_units[0].payments = { captures: [{
      id: `CAPTURE-${captures}`, status: pendingCapture ? 'PENDING' : 'COMPLETED',
      amount, final_capture: true,
    }] };
    order.status = 'COMPLETED';
    requests.set(idempotency, order);
  }
  if (failCaptureResponse) return Response.json({}, { status: 503 });
  return Response.json({ id: order.id, status: order.status });
}

try {
  const passwordHash = await seedCleanStore(state, 'integration-admin-password');
  const config = path.join(repoRoot, 'dist/server/wrangler.json');
  const { workerOptions, main, externalWorkers } = unstable_getMiniflareWorkerOptions(config);
  const modulesRoot = path.dirname(main);
  const chunks = (await readdir(path.join(modulesRoot, 'chunks'), { recursive: true }))
    .filter((file) => file.endsWith('.mjs')).map((file) => path.join(modulesRoot, 'chunks', file));
  const modules = [main, path.join(modulesRoot, 'virtual_astro_middleware.mjs'), ...chunks]
    .map((file) => ({ type: 'ESModule', path: file }));
  runtime = new Miniflare(convertV4MiniflareOptions({
    resourcePersistencePath: path.join(state, 'v3'),
    workers: [{
      ...workerOptions, modulesRules: undefined, modulesRoot, modules,
      bindings: { ...workerOptions.bindings, ...bindings }, outboundService: paypal,
    }, ...externalWorkers],
  }));
  const db = await runtime.getD1Database('DB');
  const origin = (await runtime.ready).origin;
  const { id, public_id: product, price_cents: price } = await db.prepare(
    'SELECT id, public_id, price_cents FROM products WHERE active=1 LIMIT 1',
  ).first();
  await db.batch([
    db.prepare('DELETE FROM product_variants WHERE product_id = ?').bind(id),
    db.prepare('UPDATE products SET stock=10, requires_shipping=1 WHERE id = ?').bind(id),
  ]);
  const post = (name, fields, cookie) => fetch(origin + name, {
    method: 'POST', redirect: 'manual', body: new URLSearchParams(fields),
    headers: { origin, ...(cookie && { cookie }) },
  });
  const cookies = (response) => response.headers.getSetCookie().map((header) => header.split(';')[0]);
  async function shopper() {
    const added = await post('/api/cart', { _action: 'add', product_id: product, qty: '1' });
    assert.ok(cookies(added).length, await added.text());
    const cart = cookies(added).join('; ');
    const page = await fetch(origin + '/checkout/paypal', { headers: { cookie: cart } });
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /PayPal Sandbox test checkout/);
    assert.match(html, /Order summary/);
    return [cart, ...cookies(page)].join('; ');
  }
  async function result(response, status = 200) {
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
  }
  const fields = {
    email: 'buyer@example.test', first: 'Test', last: 'Buyer', country: 'US',
    line1: '123 Example Street', city: 'Seattle', state: 'WA', postal: '98101', phone: '+12065550100',
    shipping: price >= 15000 ? 'Free shipping' : 'Standard shipping',
    note: 'Test order note', amount: '0.01', shipping_cents: '0',
  };
  const create = (cookie) => post('/api/paypal/create-order', fields, cookie);
  const capture = (cookie, orderId) => post('/api/paypal/capture-order', { orderId }, cookie);
  const stock = () => db.prepare('SELECT stock FROM products WHERE id=?').bind(id).first('stock');
  const paidCount = () => db.prepare("SELECT COUNT(*) AS n FROM orders WHERE payment_method='paypal'").first('n');
  const webhook = (type, eventId, resource, signature = 'valid-signature') => fetch(origin + '/api/paypal/webhook', {
    method: 'POST', headers: {
      'content-type': 'application/json', 'paypal-auth-algo': 'fixture',
      'paypal-cert-url': 'https://example.test/cert', 'paypal-transmission-id': 'T-1',
      'paypal-transmission-sig': signature, 'paypal-transmission-time': '2026-01-01T00:00:00Z',
    },
    body: JSON.stringify({ id: eventId, event_type: `PAYMENT.CAPTURE.${type}`, resource }),
  });

  const admin = await adminCookie({ authSecret: bindings.AUTH_SECRET, passwordHash });
  const managed = {
    _action: 'save_paypal', paypal_mode: 'sandbox',
    paypal_client_id: bindings.PAYPAL_CLIENT_ID, paypal_merchant_id: bindings.PAYPAL_MERCHANT_ID,
    paypal_webhook_id: bindings.PAYPAL_WEBHOOK_ID,
  };
  const invalid = await post('/admin/settings', { ...managed, paypal_webhook_id: '', paypal_enabled: '1' }, admin);
  assert.match(await invalid.text(), /Enter all three PayPal IDs/);
  const disabled = await post('/admin/settings', managed, admin);
  assert.equal(disabled.status, 303);
  assert.match(disabled.headers.get('location'), /#paypal-settings$/);
  const setting = await db.prepare("SELECT value FROM settings WHERE key = 'paypal_checkout'").first('value');
  assert.deepEqual(JSON.parse(setting), {
    enabled: false, mode: 'sandbox', clientId: bindings.PAYPAL_CLIENT_ID,
    merchantId: bindings.PAYPAL_MERCHANT_ID, webhookId: bindings.PAYPAL_WEBHOOK_ID,
  });
  assert.ok(!setting.includes(bindings.PAYPAL_CLIENT_SECRET));
  await result(await post('/api/paypal/create-order', fields, ''), 503);
  const enabled = await post('/admin/settings', { ...managed, paypal_enabled: '1' }, admin);
  assert.equal(enabled.status, 303);
  const saved = await fetch(origin + '/admin/settings', { headers: { cookie: admin } });
  const savedHtml = await saved.text();
  assert.equal(saved.status, 200);
  assert.match(savedHtml, /Configured in Cloudflare Workers Secrets/);
  assert.match(savedHtml, /name="paypal_enabled" value="1" checked/);
  assert.ok(!savedHtml.includes(bindings.PAYPAL_CLIENT_SECRET));

  const cookie = await shopper();
  const review = await runtime.dispatchFetch('https://kailashorigin.com/checkout/paypal', { headers: { cookie } });
  const preview = await review.text();
  assert.equal(review.status, 200);
  assert.match(preview, /PayPal checkout is currently being prepared/);
  assert.doesNotMatch(preview, /data-client-id|<paypal-button/);
  assert.equal(remote.size, 0);
  await result(await post('/api/paypal/create-order', { ...fields, postal: 'invalid' }, cookie), 422);
  const [first, retry] = await Promise.all([create(cookie).then((response) => result(response)), create(cookie).then((response) => result(response))]);
  assert.equal(first.orderId, retry.orderId);
  const order = remote.get(first.orderId);
  const totalCents = price + (price >= 15000 ? 0 : 1500);
  assert.equal(Number(order.purchase_units[0].amount.value) * 100, totalCents);
  assert.equal(await stock(), 9);
  assert.equal(await paidCount(), 0);
  await result(await capture(await shopper(), first.orderId), 409);
  assert.equal(captures, 0);
  order.status = 'APPROVED';
  failCaptureResponse = true;
  await result(await capture(cookie, first.orderId), 503);
  assert.equal(await paidCount(), 0);
  failCaptureResponse = false;
  const confirmation = await result(await capture(cookie, first.orderId));
  assert.equal(confirmation.status, 'paid');
  assert.equal((await result(await capture(cookie, first.orderId))).confirmation, confirmation.confirmation);
  assert.equal(captures, 1);
  assert.equal(await paidCount(), 1);
  assert.equal(await stock(), 9);
  const confirmed = await fetch(origin + confirmation.confirmation, { headers: { cookie } });
  const confirmedHtml = await confirmed.text();
  assert.match(confirmedHtml, /Thank you! Your order is confirmed\./);
  assert.match(confirmedHtml, /Test order note/);
  assert.match(confirmedHtml, /123 Example Street/);
  assert.match(confirmedHtml, /Sandbox test order/);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM order_notifications').first('n'), 0);
  const publicId = order.purchase_units[0].reference_id;
  const fulfillment = await post(`/api/admin/orders/${publicId}`, { _action: 'fulfill' }, admin);
  assert.match(decodeURIComponent(fulfillment.headers.get('location')), /Sandbox orders cannot be changed/);

  const resource = { ...order.purchase_units[0].payments.captures[0], supplementary_data: { related_ids: { order_id: first.orderId } } };
  await result(await webhook('COMPLETED', 'event-1', resource, 'invalid'), 400);
  await result(await webhook('COMPLETED', 'event-1', resource));
  await result(await webhook('COMPLETED', 'event-1', resource));
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM paypal_webhook_events').first('n'), 1);
  const disabledWithOrder = await post('/admin/settings', managed, admin);
  assert.equal(disabledWithOrder.status, 303);
  await result(await create(cookie), 503);
  const refundResource = {
    id: 'REFUND-1', status: 'COMPLETED', supplementary_data: { related_ids: { capture_id: resource.id } },
    seller_payable_breakdown: { total_refunded_amount: { currency_code: 'USD', value: '1.00' } },
  };
  await result(await webhook('REFUNDED', 'event-2', refundResource));
  await result(await webhook('REFUNDED', 'event-2', refundResource));
  assert.equal(await db.prepare('SELECT status FROM paypal_checkouts WHERE public_id=?').bind(publicId).first('status'), 'partially_refunded');
  assert.equal(await db.prepare('SELECT refunded_cents FROM orders WHERE public_id=?').bind(publicId).first('refunded_cents'), 100);
  await result(await webhook('REVERSED', 'event-3', resource));
  assert.equal(await db.prepare('SELECT status FROM orders WHERE public_id=?').bind(publicId).first('status'), 'reversed');

  assert.equal((await post('/admin/settings', { ...managed, paypal_enabled: '1' }, admin)).status, 303);
  const cancelled = await shopper();
  const cancelOrder = await result(await create(cancelled));
  assert.equal(await stock(), 8);
  assert.equal((await result(await post('/api/paypal/cancel-order', { orderId: cancelOrder.orderId }, cancelled))).status, 'cancelled');
  assert.equal(await stock(), 9);
  assert.notEqual((await result(await create(cancelled))).orderId, cancelOrder.orderId);

  const denied = await shopper();
  const deniedOrder = await result(await create(denied));
  remote.get(deniedOrder.orderId).status = 'APPROVED';
  declineCapture = true;
  assert.equal((await result(await capture(denied, deniedOrder.orderId))).status, 'failed');
  declineCapture = false;
  assert.equal(await paidCount(), 1);

  const mismatch = await shopper();
  const wrong = await result(await create(mismatch));
  remote.get(wrong.orderId).status = 'APPROVED';
  wrongCapture = true;
  await result(await capture(mismatch, wrong.orderId), 503);
  wrongCapture = false;
  assert.equal(await paidCount(), 1);

  const processing = await shopper();
  const waiting = await result(await create(processing));
  const waitingOrder = remote.get(waiting.orderId);
  waitingOrder.status = 'APPROVED';
  pendingCapture = true;
  assert.equal((await result(await capture(processing, waiting.orderId))).status, 'processing');
  assert.equal(await paidCount(), 1);
  const waitingCapture = waitingOrder.purchase_units[0].payments.captures[0];
  waitingCapture.status = 'COMPLETED';
  await result(await webhook('COMPLETED', 'event-4', {
    ...waitingCapture, supplementary_data: { related_ids: { order_id: waiting.orderId } },
  }));
  assert.equal((await result(await capture(processing, waiting.orderId))).status, 'paid');
  assert.equal(await paidCount(), 2);
  console.log('PayPal mock integration passed: guest cart, server pricing, retry, settlement, cancellation, webhook dedupe, partial refund, reversal, and sandbox fulfillment.');
} finally {
  await runtime?.dispose();
  await rm(state, { recursive: true, force: true });
}
