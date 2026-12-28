import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import {
  adminCookie,
  assertBuiltArtifactIsFresh,
  dumpLogs,
  freePort,
  observed,
  repoRoot,
  seedCleanStore,
  startWorker,
  stopWorker,
} from '../helpers/wrangler-admin.mjs';

/**
 * Quantity + per-item notes, end to end over real HTTP against the BUILT Worker.
 *
 * Everything here is what a shopper, a merchant, or an operator can observe:
 * the status and Location of each post, what the cart / express / checkout /
 * order / admin pages render, and what actually landed in D1. The unit tests
 * cover the rules in isolation; this pins the seams between routes — the place
 * where a quantity or a note is most easily dropped:
 *
 *   - add to cart with a quantity, merging, and refusal of bad quantities;
 *   - the same item with different notes as different lines, through
 *     update / remove, in the drawer fragment and on the full cart page;
 *   - cookies from before notes existed, and tampered ones;
 *   - Buy now as POST → 303 → GET, with the note never in the URL;
 *   - every way an order is started (cart, express, the in-app /checkout step,
 *     the JSON API) carrying quantity + note through payment into order_items;
 *   - the custom-size rule: the order note is required only for a custom-size
 *     line that has no item note;
 *   - orders stay paid-only: nothing is written to `orders` before payment;
 *   - and no response anywhere is a 500.
 *
 * Shipping runs in two phases, because it decides which code an order goes
 * through. OFF: the chosen rail takes the order straight from /api/checkout —
 * the path a hosted rail (Stripe's page) takes. ON: rails that cannot collect an
 * address go through the in-app /checkout step first.
 *
 * Payments are the store's own demo rail (no real charge). The settlement
 * mechanics of the hosted rails (Stripe / OpenNode / the Lightning webhook) are
 * covered by test/integration/reservations.mjs, which drives the same
 * snapshot → recordPaidOrder path those webhooks use.
 *
 * Build first (`npx astro build`, or `npm run test:d1`); this script boots the
 * artifact and never builds it.
 */

const ADMIN_PASSWORD = 'integration-admin-password';
const AUTH_SECRET = 'integration-secret';
const MAX_NOTE = 300;

const P = 'prod_n0tebrace1';
const SMALL = 'var_aaaaaaa001';
const CUSTOM = 'var_aaaaaaa002';
const SOLD_OUT = 'var_aaaaaaa003';
const EXTRA = 'xtra_wrap000011';
const PRODUCT_PATH = '/products/note-bracelet';

const d1Timing = { calls: 0, ms: 0 };
const httpTiming = { attempts: 0, failures: 0, ms: 0 };
const seconds = (ms) => `${(ms / 1000).toFixed(2)}s`;

function reportTiming(label, start) {
  console.log(`[item-notes] ${label}: ${seconds(performance.now() - start)}`);
}

async function timeD1(operation, command) {
  const start = performance.now();
  try {
    return await command();
  } finally {
    d1Timing.calls++;
    const elapsed = performance.now() - start;
    d1Timing.ms += elapsed;
    if (elapsed >= 1_000 || operation === 'write') {
      console.log(`[item-notes] D1 ${operation}: ${seconds(elapsed)}`);
    }
  }
}

async function timeHttp(label, operation) {
  const start = performance.now();
  try {
    return await operation();
  } finally {
    const elapsed = performance.now() - start;
    httpTiming.ms += elapsed;
    if (elapsed >= 1_000) console.log(`[item-notes] ${label}: ${seconds(elapsed)}`);
  }
}

async function timedFetch(url, init) {
  httpTiming.attempts++;
  const label = `HTTP ${init.method ?? 'GET'} /${url.pathname.split('/')[1]}`;
  try {
    return await timeHttp(label, () => fetch(url, init));
  } catch (error) {
    httpTiming.failures++;
    console.log(`[item-notes] ${label} failed (${error.cause?.code ?? error.name})`);
    throw error;
  }
}

const steps = [];
async function step(name, fn) {
  const start = performance.now();
  await fn();
  steps.push(name);
  console.log(`  ✓ ${name} (${seconds(performance.now() - start)})`);
}

/** One shopper's cookies, read from Set-Cookie the way a browser would. */
class Shopper {
  constructor(origin) {
    this.origin = origin;
    this.cookies = new Map();
    this.locale = 'en';
  }
  get cookieHeader() {
    const parts = [...this.cookies].map(([name, value]) => `${name}=${value}`);
    if (this.locale) parts.push(`locale=${this.locale}`);
    return parts.join('; ');
  }
  async exchange(target, { method = 'GET', fields, json, headers = {} } = {}) {
    const url = new URL(target, this.origin);
    const isForm = fields !== undefined;
    const init = {
      method,
      redirect: 'manual',
      headers: {
        cookie: this.cookieHeader,
        ...(method === 'GET' ? {} : { origin: this.origin }),
        ...(isForm
          ? { 'content-type': 'application/x-www-form-urlencoded' }
          : json
            ? { 'content-type': 'application/json' }
            : {}),
        ...headers,
      },
      body: isForm ? new URLSearchParams(fields).toString() : json ? JSON.stringify(json) : undefined,
    };
    // `wrangler dev` occasionally drops a connection (a transport failure, no
    // response at all). Retry only that — the same policy the other integration
    // gates use; a completed response is never retried.
    let res;
    for (let attempt = 1; ; attempt++) {
      try {
        res = await timedFetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
        break;
      } catch (error) {
        if (attempt >= 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
    }
    for (const raw of res.headers.getSetCookie()) {
      const pair = raw.split(';')[0];
      const equals = pair.indexOf('=');
      if (equals > 0) this.cookies.set(pair.slice(0, equals), pair.slice(equals + 1));
    }
    const text = await timeHttp('Read HTTP response body', () => res.text());
    observed.push({ method, path: url.pathname + url.search, status: res.status });
    return { status: res.status, location: res.headers.get('location'), headers: res.headers, text };
  }
  /** The cart as this shopper's cookie holds it (the format is the app's own). */
  get cart() {
    const raw = this.cookies.get('cart');
    return raw ? JSON.parse(decodeURIComponent(raw)) : { v: 2, items: {} };
  }
}

/** Page text with tags and runs of whitespace collapsed, for readable asserts. */
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const count = (haystack, needle) => haystack.split(needle).length - 1;
const errorOf = (location, origin) => new URL(location, origin).searchParams.get('error') ?? '';
/** Redirects answer with absolute URLs; assertions care about the path. */
const pathOf = (location, origin) => new URL(location, origin).pathname;
/**
 * A URL the app built from the request origin. `wrangler dev` simulates this
 * Worker's custom-domain route, so it reports that domain (not the loopback
 * address) as `request.url` — Location headers are rebased back by the dev
 * proxy, but URLs inside a JSON body are not. Fetch those through this origin.
 */
const onThisWorker = (url, origin) => {
  const parsed = new URL(url, origin);
  return parsed.pathname + parsed.search;
};
/** Bare GET with the same transport-failure retry as everything else. */
const fetchWithRetry = async (url, headers = {}) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await timedFetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      return { status: res.status, text: await timeHttp('Read HTTP response body', () => res.text()) };
    } catch (error) {
      if (attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
};
/** Just the purchase form of a product page (the header has forms of its own). */
const purchaseForm = (html) => {
  const marker = html.indexOf('data-purchase-form');
  if (marker === -1) return '';
  const start = html.lastIndexOf('<form', marker);
  return html.slice(start, html.indexOf('</form>', start));
};

let stateDir = null;
let d1Runtime = null;
const startedAt = Date.now();

try {
  assertBuiltArtifactIsFresh();
  stateDir = await mkdtemp(path.join(os.tmpdir(), 'minshop-item-notes.'));
  console.log(`state dir: ${stateDir}`);

  const seedStarted = performance.now();
  const passwordHash = await seedCleanStore(stateDir, ADMIN_PASSWORD);
  reportTiming('Migrate and seed clean store', seedStarted);
  const admin = await adminCookie({ authSecret: AUTH_SECRET, passwordHash });

  const d1Started = performance.now();
  const config = JSON.parse(await readFile(path.join(repoRoot, 'dist/server/wrangler.json'), 'utf8'));
  const binding = config.d1_databases?.find((entry) => entry.binding === 'DB');
  if (!binding) throw new Error('Built Worker configuration is missing the DB binding');
  // Match Wrangler's local D1 persistence so direct assertions see the same
  // committed rows as the HTTP Worker, without booting workerd for every query.
  d1Runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: '',
    cf: false,
    resourcePersistencePath: path.join(stateDir, 'v3'),
    d1Databases: { DB: binding.preview_database_id ?? binding.database_id ?? binding.binding },
  }));
  const db = await d1Runtime.getD1Database('DB');
  reportTiming('Open local D1 binding', d1Started);
  const query = async (command) => (await timeD1('read', () => db.prepare(command).all())).results;

  const zone = {
    name: 'Everywhere',
    countries: ['*'],
    rates: [{ label: 'Standard', pricing: { type: 'flat', amountCents: 500 } }],
    freeOverCents: null,
  };
  const setShipping = (enabled) => timeD1('write', () =>
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shipping_config', ?)")
      .bind(JSON.stringify({ schema: 3, revision: 1, enabled, packageWeightGrams: 0, zones: [zone] }))
      .run(),
  );

  // One bracelet with every option shape: an ordinary size, a custom-size
  // option (size_kind 2 — the one that makes a measurement mandatory), a
  // sold-out size, and an add-on. Stock is per variant so reservations show.
  // Shipping starts OFF: the first orders go straight from /api/checkout to the
  // rail, the way a hosted rail's do.
  await timeD1('write', () => db.batch([
    db.prepare(`INSERT INTO products (name, slug, description, price_cents, stock, public_id, variant_label, weight_grams)
     VALUES ('Note Bracelet', 'note-bracelet', 'A bracelet for the item-note tests.', 2400, 30, '${P}', 'Size', 100)`),
    db.prepare(`INSERT INTO product_variants (product_id, label, price_cents, stock, sku, position, public_id, size_kind)
     SELECT p.id, v.label, v.price, v.stock, NULL, v.pos, v.pid, v.kind FROM products p
     JOIN (SELECT 'Small' AS label, 2400 AS price, 10 AS stock, 0 AS pos, '${SMALL}' AS pid, 0 AS kind
           UNION ALL SELECT 'Customize', 2600, 60, 1, '${CUSTOM}', 2
           UNION ALL SELECT 'Large', 2600, 0, 2, '${SOLD_OUT}', 0) v
     WHERE p.slug = 'note-bracelet'`),
    db.prepare(`INSERT INTO product_extras (product_id, label, price_delta_cents, position, public_id)
     SELECT p.id, 'Polishing cloth', 300, 0, '${EXTRA}' FROM products p WHERE p.slug = 'note-bracelet'`),
  ]));
  await setShipping(false);

  const workerStarted = performance.now();
  const port = await freePort();
  const { origin } = await startWorker({ stateDir, port, authSecret: AUTH_SECRET, label: 'item-notes' });
  reportTiming('Start Worker and wait for HTTP', workerStarted);
  const ordersCount = async () => (await query('SELECT COUNT(*) AS n FROM orders'))[0].n;
  const pendingCount = async () => (await query('SELECT COUNT(*) AS n FROM pending_payments'))[0].n;
  const itemsOf = async (orderPublicId) =>
    await query(
      `SELECT oi.name, oi.quantity, oi.variant_id, oi.note FROM order_items oi
        JOIN orders o ON o.id = oi.order_id WHERE o.public_id = '${orderPublicId}' ORDER BY oi.id`,
    );
  const variantStock = async (publicId) =>
    (await query(`SELECT stock FROM product_variants WHERE public_id = '${publicId}'`))[0].stock;
  /** Approve a demo payment and return the public id of the order it created. */
  const payDemo = async (shopper, payTarget) => {
    // Callers hand over the 303's Location, which is absolute; everything below
    // is about the path.
    const payPath = pathOf(payTarget, shopper.origin);
    const approve = await shopper.exchange(payPath, {
      method: 'POST',
      fields: { outcome: 'approve', email: 'buyer@example.com' },
    });
    assert.equal(approve.status, 303, `demo approval answered ${approve.status}`);
    assert.equal(pathOf(approve.location, shopper.origin), `/order/${payPath.slice('/pay/'.length)}`);
    return (await query('SELECT public_id FROM orders ORDER BY id DESC LIMIT 1'))[0].public_id;
  };

  // ───────────────────────────────────────────────────────────── product page
  await step('product page: quantity + note controls, in both languages, no script needed', async () => {
    const shopper = new Shopper(origin);
    const page = await shopper.exchange(PRODUCT_PATH);
    assert.equal(page.status, 200);
    const html = purchaseForm(page.text);
    assert.ok(html.startsWith('<form'), 'the product page has no purchase form');
    const qty = html.match(/<input[^>]*name="qty"[^>]*>/)?.[0] ?? '';
    assert.match(qty, /type="number"/);
    assert.match(qty, /value="1"/, 'quantity does not default to 1');
    assert.match(qty, /min="1"/);
    assert.match(qty, /max="99"/);
    assert.match(qty, /step="1"/);
    assert.match(html, /<label[^>]*for="qty"[^>]*>[^<]*Quantity/);
    const note = html.match(/<textarea[^>]*name="item_note"[^>]*>/)?.[0] ?? '';
    assert.match(note, new RegExp(`maxlength="${MAX_NOTE}"`));
    assert.doesNotMatch(note, /required/, 'the item note must be optional');
    // One form carries the variant, the add-on, the quantity and the note for
    // BOTH buttons; Buy now is a POST with the drawer opt-out. (The page's
    // other forms — search, language — are outside the purchase block.)
    // (The page's own script refers to the same attribute, so count the tags.)
    assert.equal((page.text.match(/<form[^>]*data-purchase-form/g) ?? []).length, 1, 'the purchase block should be a single form');
    assert.equal(count(html, '<form'), 1, 'the purchase form nests no other form');
    assert.match(html, new RegExp(`name="variant_id"[^>]*value="${SMALL}"`));
    assert.match(html, new RegExp(`name="extra"[^>]*value="${EXTRA}"`));
    assert.match(html, /formaction="\/express"/);
    assert.match(html, /formmethod="POST"/);
    assert.match(html, /data-fullpage/);
    assert.doesNotMatch(html, /formmethod="GET"/);
    // No stock count is published, and the sold-out size cannot be chosen.
    assert.doesNotMatch(html, /data-stock=/);
    assert.match(html, new RegExp(`value="${SOLD_OUT}"[^>]*disabled`));
    // The − / + buttons exist for script only.
    assert.match(html, /data-qty-step="-1"[^>]*hidden|hidden[^>]*data-qty-step="-1"/);

    shopper.locale = 'zh-CN';
    const zh = text((await shopper.exchange(PRODUCT_PATH)).text);
    assert.match(zh, /数量/);
    assert.match(zh, /为这件商品添加备注/);
    assert.match(zh, /加入购物车/);
    assert.match(zh, /立即购买/);
    // Custom size is its own field with its own prompt — the note is not a size.
    assert.match(zh, /手围尺寸/);
    assert.match(zh, /仅在选择 Customize 时必填/);
  });

  await step('a product WITHOUT options gets the same quantity and note in one form', async () => {
    const catalogBody = JSON.parse((await fetchWithRetry(new URL('/api/products?limit=50', origin))).text);
    const plain =
      catalogBody.products.find((p) => p.variant_label === null && p.in_stock && (p.extras ?? []).length === 0) ??
      catalogBody.products.find((p) => p.variant_label === null && p.in_stock);
    assert.ok(plain, 'the seed has no variant-free, in-stock product');
    const pageText = (await new Shopper(origin).exchange(`/products/${plain.slug}`)).text;
    const html = purchaseForm(pageText);
    assert.ok(html.startsWith('<form'), 'a plain product has a purchase form');
    assert.equal((pageText.match(/<form[^>]*data-purchase-form/g) ?? []).length, 1);
    assert.equal(count(html, '<form'), 1);
    assert.equal(count(html, 'name="qty"'), 1);
    assert.equal(count(html, 'name="item_note"'), 1);
    assert.doesNotMatch(html, /name="variant_id"|name="extra"/, 'a product without options has no option fields');
    assert.match(html, /Add to cart/);
    assert.match(html, /formaction="\/express"/);
    // A sold-out product shows a label and nothing that could start a purchase.
    const soldOut = catalogBody.products.find((p) => !p.in_stock);
    if (soldOut) {
      const gone = (await new Shopper(origin).exchange(`/products/${soldOut.slug}`)).text;
      assert.doesNotMatch(gone, /name="qty"/);
      assert.doesNotMatch(gone, /name="item_note"/);
      assert.doesNotMatch(gone, /formaction="\/express"/);
    }
  });

  // ──────────────────────────────────────────────────────────── add to cart
  const shopper = new Shopper(origin);
  const PARTIAL = { headers: { 'x-partial': '1' } };
  const addToCart = (fields, options = {}) =>
    shopper.exchange('/api/cart', { method: 'POST', fields: { _action: 'add', product_id: P, ...fields }, ...options });
  const cartCount = async () => (await shopper.exchange('/partials/cart-count')).text;
  // The explicit wrist measurement a custom-size option now requires.
  const SIZE = '16.5';
  const SIZE_UNIT = 'cm';
  const sizeFields = (size = SIZE, unit = SIZE_UNIT) => ({ custom_size: size, custom_size_unit: unit });

  await step('a plain form post (no script) adds the chosen quantity', async () => {
    const before = await ordersCount();
    const res = await addToCart({ variant_id: SMALL, qty: '3' });
    assert.equal(res.status, 303, `add answered ${res.status}`);
    assert.equal(res.location, '/cart');
    assert.equal(await cartCount(), '{"count":3}');
    assert.equal((await shopper.exchange('/cart')).status, 200);
    assert.equal(await ordersCount(), before, 'adding to the cart must not create an order');
  });

  await step('adding again adds onto the same line; other options are other lines', async () => {
    assert.equal((await addToCart({ variant_id: SMALL, qty: '2' })).status, 303);
    // Stock is checked against the pool including what the cart already
    // holds: Small has 10, the cart holds 5, so 99 more is refused (303 back
    // to the product page with the message), not clamped into the cart.
    const overStock = await addToCart({ variant_id: SMALL, qty: '99' });
    assert.equal(overStock.status, 303);
    assert.match(errorOf(overStock.location, origin), /Only 10 available/);
    assert.equal(await cartCount(), '{"count":5}', 'a refused add leaves the cart untouched');
    // The sold-out size cannot enter the cart at all.
    const soldOut = await addToCart({ variant_id: SOLD_OUT, qty: '1' });
    assert.match(errorOf(soldOut.location, origin), /sold out/);
    assert.equal(await cartCount(), '{"count":5}');
    // Start over with a cart whose numbers are easy to follow.
    shopper.cookies.delete('cart');
    shopper.cookies.delete('cart_n');
    await addToCart({ variant_id: SMALL, qty: '3' });
    await addToCart({ variant_id: SMALL, qty: '2' });
    await addToCart({ variant_id: CUSTOM, ...sizeFields(), qty: '1' });
    await addToCart({ variant_id: SMALL, extra: EXTRA, qty: '1' });
    assert.equal(await cartCount(), '{"count":7}');
    assert.equal(Object.keys(shopper.cart.items).length, 3, 'small, customize, and small+add-on are three lines');
    // A variant is still mandatory.
    const noVariant = await addToCart({ qty: '1' });
    assert.match(errorOf(noVariant.location, origin), /choose a Size/);
    assert.equal(await cartCount(), '{"count":7}');
  });

  await step('an omitted quantity still means 1 (a page cached before the control)', async () => {
    const cached = new Shopper(origin);
    const res = await cached.exchange('/api/cart', {
      method: 'POST',
      fields: { _action: 'add', product_id: P, variant_id: SMALL },
    });
    assert.equal(res.status, 303);
    assert.equal((await cached.exchange('/partials/cart-count')).text, '{"count":1}');
  });

  const NOTE_A = 'Please gift wrap in red';
  const NOTE_B = 'Wrist 16.5 cm';

  await step('the drawer flow: same note merges, different notes stay apart', async () => {
    const addNote = (variant, note, qty = '1') =>
      addToCart(
        {
          variant_id: variant,
          ...(variant === CUSTOM ? sizeFields() : {}),
          item_note: note,
          qty,
        },
        PARTIAL,
      );
    assert.equal((await addNote(CUSTOM, NOTE_A)).status, 204);
    assert.equal((await addNote(CUSTOM, NOTE_B, '2')).status, 204);
    assert.equal((await addNote(CUSTOM, NOTE_A, '2')).status, 204);
    assert.equal((await addNote(CUSTOM, '   ')).status, 204, 'a blank note is no note');
    // customize: 1 (no note) + 1 (blank = plain) + 3 (A) + 2 (B); small 5; small+extra 1.
    assert.equal(await cartCount(), '{"count":13}');
    const cart = shopper.cart;
    assert.equal(Object.keys(cart.items).length, 5);
    assert.deepEqual(
      Object.entries(cart.items)
        .filter(([key]) => cart.notes[key])
        .map(([key, qty]) => [cart.notes[key], qty]),
      [[NOTE_A, 3], [NOTE_B, 2]],
    );
    assert.equal(Object.keys(cart.notes).length, 2, 'exactly the two noted lines carry a note');
    // The text lives beside the key, never in it.
    assert.ok(!JSON.stringify(Object.keys(cart.items)).includes('gift'), 'note text is never part of a key');
    // What the drawer actually shows the shopper.
    const fragment = text((await shopper.exchange('/partials/cart')).text);
    assert.equal(count(fragment, NOTE_A), 1);
    assert.equal(count(fragment, NOTE_B), 1);
    assert.match(fragment, /Note: Please gift wrap in red/);
    assert.match(fragment, /Note: Wrist 16\.5 cm/);
  });

  await step('bad quantities are refused with a message, never silently changed', async () => {
    const before = await cartCount();
    for (const bad of ['0', '-1', '1.5', 'abc', '100', '', '1e2']) {
      const res = await addToCart({ variant_id: SMALL, qty: bad }, PARTIAL);
      assert.equal(res.status, 422, `quantity ${JSON.stringify(bad)} answered ${res.status}`);
      assert.equal(res.headers.get('x-cart-field'), 'qty');
      assert.match(res.text, /quantity from 1 to 99/);
    }
    assert.equal(await cartCount(), before, 'a refused add must leave the cart as it was');
    // Without script the message comes back on the product page.
    const plain = await addToCart({ variant_id: SMALL, qty: '0' });
    assert.equal(plain.status, 303);
    assert.equal(new URL(plain.location, origin).pathname, PRODUCT_PATH);
    assert.match(errorOf(plain.location, origin), /quantity from 1 to 99/);
    assert.match(text((await shopper.exchange(plain.location)).text), /quantity from 1 to 99/);
    // …in the shopper's language.
    shopper.locale = 'zh-CN';
    const zh = await addToCart({ variant_id: SMALL, qty: '0' }, PARTIAL);
    assert.equal(zh.status, 422);
    assert.match(zh.text, /请输入 1 到 99 之间的数量/);
    shopper.locale = 'en';
    assert.equal(await cartCount(), before);
  });

  await step('an over-long or non-text note is refused, not truncated', async () => {
    const before = await cartCount();
    const tooLong = await addToCart({ variant_id: SMALL, item_note: 'x'.repeat(MAX_NOTE + 1) }, PARTIAL);
    assert.equal(tooLong.status, 422);
    assert.equal(tooLong.headers.get('x-cart-field'), 'item_note');
    assert.match(tooLong.text, new RegExp(`${MAX_NOTE} characters or fewer`));
    const plain = await addToCart({ variant_id: SMALL, item_note: '礼'.repeat(MAX_NOTE + 1) });
    assert.equal(plain.status, 303);
    assert.match(errorOf(plain.location, origin), new RegExp(`${MAX_NOTE} characters or fewer`));
    assert.equal(await cartCount(), before, 'a refused note must not add the line without it');
    // The limit is exactly the limit: the maximum length is accepted.
    assert.equal((await addToCart({ variant_id: SMALL, item_note: 'y'.repeat(MAX_NOTE) }, PARTIAL)).status, 204);
  });

  await step('a cart that would overflow the cookie is refused with a way out', async () => {
    const full = new Shopper(origin);
    // Each CJK note costs ~2.7 KB encoded: the first fits, the second cannot.
    const add = (variant, note) =>
      full.exchange('/api/cart', {
        method: 'POST',
        fields: {
          _action: 'add',
          product_id: P,
          variant_id: variant,
          ...(variant === CUSTOM ? sizeFields() : {}),
          item_note: note,
        },
        ...PARTIAL,
      });
    assert.equal((await add(SMALL, `a${'礼'.repeat(MAX_NOTE - 1)}`)).status, 204);
    const second = await add(CUSTOM, `b${'礼'.repeat(MAX_NOTE - 1)}`);
    assert.equal(second.status, 413, `an add that would overflow answered ${second.status}`);
    assert.equal(second.headers.get('x-cart-field'), 'item_note');
    assert.match(second.text, /Shorten it or remove an item/);
    assert.equal((await full.exchange('/partials/cart-count')).text, '{"count":1}', 'the first line is still there');
    // Removing a line always fits, so the shopper can always get unstuck.
    const key = Object.keys(full.cart.items)[0];
    assert.equal(
      (await full.exchange('/api/cart', { method: 'POST', fields: { _action: 'remove', key }, ...PARTIAL })).status,
      204,
    );
    assert.equal((await full.exchange('/partials/cart-count')).text, '{"count":0}');
  });

  await step('update and remove act on the exact line, and take its note with it', async () => {
    const fragment = (await shopper.exchange('/partials/cart')).text;
    // Every line renders its key once per form (update + remove), in cart order.
    const unique = [...new Set([...fragment.matchAll(/name="key" value="([^"]+)"/g)].map((match) => match[1]))];
    assert.equal(unique.length, 6, 'the drawer lists all six lines');
    const keyOf = (note) => unique.find((key) => shopper.cart.notes[key] === note);
    assert.ok(keyOf(NOTE_A) && keyOf(NOTE_B), 'both noted lines are addressable');
    assert.notEqual(keyOf(NOTE_A), keyOf(NOTE_B));

    // Lower line B; line A keeps its quantity and its note.
    const update = await shopper.exchange('/api/cart', {
      method: 'POST',
      fields: { _action: 'update', key: keyOf(NOTE_B), qty: '1' },
    });
    assert.equal(update.status, 303);
    let cart = shopper.cart;
    assert.equal(cart.items[keyOf(NOTE_B)], 1);
    assert.equal(cart.items[keyOf(NOTE_A)], 3);
    assert.equal(cart.notes[keyOf(NOTE_A)], NOTE_A);
    assert.equal(cart.notes[keyOf(NOTE_B)], NOTE_B);
    // Setting a quantity to 0 removes the line AND its note.
    await shopper.exchange('/api/cart', { method: 'POST', fields: { _action: 'update', key: keyOf(NOTE_A), qty: '0' } });
    cart = shopper.cart;
    assert.equal(cart.items[keyOf(NOTE_A)], undefined);
    assert.equal(cart.notes[keyOf(NOTE_A)], undefined, 'a removed line must not leave its note behind');
    assert.equal(cart.items[keyOf(NOTE_B)], 1);
    assert.equal(cart.notes[keyOf(NOTE_B)], NOTE_B, 'the other noted line is untouched');
    // …and so does Remove.
    const remove = await shopper.exchange('/api/cart', {
      method: 'POST',
      fields: { _action: 'remove', key: keyOf(NOTE_B) },
    });
    assert.equal(remove.status, 303);
    assert.equal(shopper.cart.notes[keyOf(NOTE_B)], undefined);
    assert.equal(Object.keys(shopper.cart.notes).length, 1, 'only the max-length test note remains');
    // small 5 + customize 2 + small+extra 1 + the 300-character note line 1.
    assert.equal(await cartCount(), '{"count":9}');
  });

  await step('the full cart page shows each line with its own note', async () => {
    const page = new Shopper(origin);
    const add = (variant, note, qty) =>
      page.exchange('/api/cart', {
        method: 'POST',
        fields: {
          _action: 'add',
          product_id: P,
          variant_id: variant,
          ...(variant === CUSTOM ? sizeFields() : {}),
          qty,
          item_note: note,
        },
        ...PARTIAL,
      });
    await add(CUSTOM, NOTE_B, '2');
    await add(SMALL, NOTE_A, '1');
    const html = (await page.exchange('/cart')).text;
    const body = text(html);
    assert.equal(count(body, NOTE_A), 1);
    assert.equal(count(body, NOTE_B), 1);
    assert.match(body, /Note: Please gift wrap in red/);
    // The note sits under its own item: B belongs to Customize, A to Small.
    assert.ok(
      body.indexOf('Customize') < body.indexOf(NOTE_B) && body.indexOf(NOTE_B) < body.indexOf('Small'),
      body.slice(0, 400),
    );
    // It is the line's note, not an order note: the cart has no order-note field.
    assert.doesNotMatch(html, /name="order_note"/);
  });

  await step('a note is rendered as text, never as markup', async () => {
    const xss = new Shopper(origin);
    const res = await xss.exchange('/api/cart', {
      method: 'POST',
      fields: { _action: 'add', product_id: P, variant_id: SMALL, item_note: '<script>alert(1)</script> & <b>bold?</b>' },
      ...PARTIAL,
    });
    assert.equal(res.status, 204);
    for (const page of ['/partials/cart', '/cart']) {
      const html = (await xss.exchange(page)).text;
      assert.doesNotMatch(html, /<script>alert/, `${page} rendered the note as markup`);
      assert.doesNotMatch(html, /<b>bold\?/);
      assert.match(html, /&lt;script&gt;/);
      assert.match(html, /&amp; &lt;b&gt;bold\?&lt;\/b&gt;/);
    }
  });

  await step('a cookie from before notes existed still works; a tampered one is not trusted', async () => {
    const old = new Shopper(origin);
    old.cookies.set('cart', encodeURIComponent(JSON.stringify({ v: 2, items: { [`${P}:${SMALL}`]: 2 } })));
    assert.equal((await old.exchange('/partials/cart-count')).text, '{"count":2}');
    assert.match(text((await old.exchange('/partials/cart')).text), /Note Bracelet/);
    // Re-writing it (an update) keeps the same bytes: no notes map appears.
    await old.exchange('/api/cart', { method: 'POST', fields: { _action: 'update', key: `${P}:${SMALL}`, qty: '4' } });
    assert.equal(decodeURIComponent(old.cookies.get('cart')), '{"v":2,"items":{"prod_n0tebrace1:var_aaaaaaa001":4}}');

    const DIGEST = 'aaaaaaaaaaaaaa';
    const cases = [
      // A line whose key claims a note but carries none is not sold as the plain item…
      [{ v: 2, items: { [`${P}:${SMALL}@${DIGEST}`]: 1 } }, 0],
      [{ v: 2, items: { [`${P}:${SMALL}@${DIGEST}`]: 1 }, notes: { [`${P}:${SMALL}@${DIGEST}`]: '' } }, 0],
      // …nor merged into a plain line of the same item that IS in the cart.
      [{ v: 2, items: { [`${P}:${SMALL}@${DIGEST}`]: 1, [P]: 1 }, notes: { [`${P}:${SMALL}@${DIGEST}`]: 'x'.repeat(MAX_NOTE + 1) } }, 1],
      // A note attached to a line that claims none is dropped, the line stays.
      [{ v: 2, items: { [P]: 2 }, notes: { [P]: 'stray' } }, 2],
      // A malformed note marker never falls back to the plain item's key.
      [{ v: 2, items: { [`${P}:${SMALL}@nope`]: 3, [`${P}@`]: 3 } }, 0],
    ];
    for (const [cookie, expected] of cases) {
      const tampered = new Shopper(origin);
      tampered.cookies.set('cart', encodeURIComponent(JSON.stringify(cookie)));
      assert.equal((await tampered.exchange('/partials/cart-count')).text, `{"count":${expected}}`, JSON.stringify(cookie));
    }
    const preNotes = new Shopper(origin);
    preNotes.cookies.set('cart', encodeURIComponent(JSON.stringify({ '5': 2 })));
    assert.equal((await preNotes.exchange('/partials/cart-count')).text, '{"count":0}');
  });

  // ───────────────────────────────────── cart → rail (shipping off, demo pay)
  const CART_LINES = [
    [`Note Bracelet — Customize (${SIZE}${SIZE_UNIT})`, 2, NOTE_B],
    ['Note Bracelet — Small', 1, 'A gift'],
    ['Note Bracelet — Small', 1, null],
  ];

  await step('cart checkout: quantity and both notes survive payment into the order', async () => {
    const buyer = new Shopper(origin);
    const add = (variant, qty, note) =>
      buyer.exchange('/api/cart', {
        method: 'POST',
        fields: {
          _action: 'add',
          product_id: P,
          variant_id: variant,
          ...(variant === CUSTOM ? sizeFields() : {}),
          qty,
          ...(note ? { item_note: note } : {}),
        },
        ...PARTIAL,
      });
    await add(CUSTOM, '2', NOTE_B);
    await add(SMALL, '1', 'A gift');
    await add(SMALL, '1');

    const before = await ordersCount();
    const start = await buyer.exchange('/api/checkout', { method: 'POST', fields: { source: 'cart', method: 'demo' } });
    assert.equal(start.status, 303, `checkout answered ${start.status}`);
    assert.ok(pathOf(start.location, origin).startsWith('/pay/otk_'), `checkout redirected to ${start.location}`);
    // Unpaid: an order is NOT written; the lines wait beside the pending payment.
    assert.equal(await ordersCount(), before, 'an unpaid cart must not create an order');
    const pending = (await query('SELECT items, reservation_id FROM pending_payments ORDER BY id DESC LIMIT 1'))[0];
    assert.deepEqual(
      JSON.parse(pending.items).map((line) => [line.n, line.q, line.nt ?? null]),
      CART_LINES,
    );
    // …and in the stock reservation that settlement reads back.
    const reserved = JSON.parse(
      (await query(`SELECT items FROM checkout_reservations WHERE public_id = '${pending.reservation_id}'`))[0].items,
    );
    assert.deepEqual(reserved.map((line) => [line.name, line.quantity, line.note ?? null]), CART_LINES);

    const payPage = await buyer.exchange(start.location);
    assert.equal(payPage.status, 200);
    assert.match(text(payPage.text), new RegExp(`Item note: ${NOTE_B}`));
    assert.match(text(payPage.text), /Item note: A gift/);

    const orderPublicId = await payDemo(buyer, start.location);
    assert.deepEqual((await itemsOf(orderPublicId)).map((row) => [row.name, row.quantity, row.note]), CART_LINES);
    assert.equal(await variantStock(SMALL), 8, 'stock moved by the ordered quantity, not by 1 per line');
    assert.equal(await variantStock(CUSTOM), 58);

    const orderToken = pathOf(start.location, origin).slice('/pay/'.length);
    const confirmation = text((await buyer.exchange(`/order/${orderToken}`)).text);
    assert.equal(count(confirmation, NOTE_B), 1);
    assert.equal(count(confirmation, 'A gift'), 1);
    assert.match(confirmation, /Item note: Wrist 16\.5 cm/);
    buyer.locale = 'zh-CN';
    assert.match(text((await buyer.exchange(`/order/${orderToken}`)).text), new RegExp(`商品备注： ?${NOTE_B}`));

    // The merchant sees each note under its own line, apart from the order note.
    const adminPage = await fetchWithRetry(new URL(`/admin/orders/${orderPublicId}`, origin), { cookie: admin });
    const adminText = text(adminPage.text);
    observed.push({ method: 'GET', path: '/admin/orders/…', status: adminPage.status });
    assert.equal(adminPage.status, 200, `admin order page answered ${adminPage.status}`);
    assert.match(adminText, new RegExp(`Item note: ${NOTE_B}`));
    assert.match(adminText, /Item note: A gift/);
    assert.equal(count(adminText, 'Item note'), 2);
    assert.doesNotMatch(adminText, /Order note/, 'this order has no order-level note');
  });

  // ────────────────────────────────────────────────────────────── Buy now
  const ENGRAVE = 'Engrave: 藏地之旅\nsecond line';
  const buyNow = (shopper, fields) => shopper.exchange('/express', { method: 'POST', fields: { product_id: P, ...fields } });

  await step('Buy now: POST → 303 → GET, quantity and note intact, note never in the URL', async () => {
    const buyer = new Shopper(origin);
    const before = await ordersCount();
    const post = await buyNow(buyer, { variant_id: CUSTOM, ...sizeFields(), qty: '3', item_note: ENGRAVE });
    assert.equal(post.status, 303, `Buy now answered ${post.status}`);
    const landed = new URL(post.location, origin);
    assert.equal(landed.pathname, '/express');
    assert.equal(landed.searchParams.get('product_id'), P);
    assert.equal(landed.searchParams.get('variant_id'), CUSTOM);
    assert.equal(landed.searchParams.get('qty'), '3');
    assert.equal(landed.searchParams.get('size'), `${SIZE}${SIZE_UNIT}`, 'the size travels, encoded');
    // The note crosses in a short-lived HttpOnly cookie bound to a nonce.
    assert.ok(!decodeURIComponent(post.location).includes('Engrave'), 'the note must not be in the URL');
    assert.ok(!post.location.includes('%E8%97%8F'), 'the note must not be in the URL, encoded or not');
    const stash = post.headers.getSetCookie().find((raw) => raw.startsWith('express_note='));
    assert.ok(stash, 'Buy now did not stash the note');
    assert.match(stash, /HttpOnly/);
    assert.match(stash, /SameSite=Lax/i);
    assert.equal(
      landed.searchParams.get('n'),
      JSON.parse(decodeURIComponent(buyer.cookies.get('express_note'))).n,
    );

    // The landing page is a plain GET: it survives reload and shows everything.
    const page = await buyer.exchange(post.location);
    assert.equal(page.status, 200);
    const body = text(page.text);
    assert.match(body, /Qty 3/);
    assert.match(body, /Wrist 16\.5cm/);
    assert.match(body, /Item note: Engrave: 藏地之旅 second line/);
    assert.doesNotMatch(page.text, /<textarea[^>]*name="order_note"[^>]*required/, 'a sized custom line needs no order note');
    assert.equal(text((await buyer.exchange(post.location)).text), body, 'reloading the Buy-now page must show the same order');
    assert.equal(await ordersCount(), before);
    // The method form carries the whole line forward, in a body.
    assert.match(page.text, /name="item_note" value="Engrave: 藏地之旅&#10;second line"|name="item_note" value="Engrave: 藏地之旅\nsecond line"/);
    assert.match(page.text, /name="qty" value="3"/);
    assert.match(page.text, /name="custom_size" value="16\.5cm"/);
    assert.match(page.text, /method="POST"/);
  });

  await step('Buy now → demo payment: the order carries quantity 3 and the note', async () => {
    const buyer = new Shopper(origin);
    const before = await ordersCount();
    const post = await buyNow(buyer, { variant_id: CUSTOM, ...sizeFields(), qty: '3', item_note: ENGRAVE });
    // What the express page's method form posts.
    const start = await buyer.exchange('/api/checkout', {
      method: 'POST',
      fields: { product_id: P, variant_id: CUSTOM, ...sizeFields(), qty: '3', item_note: ENGRAVE, checkout_start: '1', method: 'demo', order_note: '' },
    });
    assert.equal(start.status, 303, `checkout answered ${start.status}: ${start.text.slice(0, 200)}`);
    assert.equal(await ordersCount(), before);
    const orderPublicId = await payDemo(buyer, start.location);
    assert.deepEqual(
      (await itemsOf(orderPublicId)).map((row) => [row.name, row.quantity, row.note]),
      [[`Note Bracelet — Customize (${SIZE}${SIZE_UNIT})`, 3, ENGRAVE]],
    );
    assert.equal(await variantStock(CUSTOM), 55);
    assert.ok(post.location, 'the Buy-now redirect is still a normal 303');
  });

  await step('Buy now without a size goes back to the product page to be redone', async () => {
    const link = `/express?product_id=${P}&variant_id=${CUSTOM}`;
    const res = await new Shopper(origin).exchange(link);
    assert.equal(res.status, 303, `a sizeless Buy-now link answered ${res.status}`);
    assert.equal(new URL(res.location, origin).pathname, PRODUCT_PATH);
    assert.match(errorOf(res.location, origin), /wrist size/i);
    // Garbage in the size parameter is treated the same way.
    const bad = await new Shopper(origin).exchange(`${link}&size=abc`);
    assert.equal(bad.status, 303);
    assert.match(errorOf(bad.location, origin), /wrist size/i);
    // A sized link still renders normally.
    const good = await new Shopper(origin).exchange(`${link}&size=16.5cm`);
    assert.equal(good.status, 200);
    assert.match(text(good.text), /Qty 1/);
    // A stash left by someone else's abandoned Buy now cannot attach to it:
    // without this request's own nonce the cookie is never read.
    const stasher = new Shopper(origin);
    await buyNow(stasher, { variant_id: CUSTOM, ...sizeFields(), qty: '1', item_note: 'someone else’s note' });
    const legacy = new Shopper(origin);
    legacy.cookies.set('express_note', stasher.cookies.get('express_note'));
    assert.doesNotMatch(text((await legacy.exchange(`${link}&size=16.5cm`)).text), /someone else/);
    assert.doesNotMatch(text((await legacy.exchange(`${link}&size=16.5cm&n=${'0'.repeat(32)}`)).text), /someone else/);
    assert.doesNotMatch(text((await legacy.exchange(`${link}&size=16.5cm&n=not-the-nonce`)).text), /someone else/);
  });

  await step('Buy now refuses a bad quantity, too many, or a bad note — before anything is created', async () => {
    const orders = await ordersCount();
    const pending = await pendingCount();
    for (const qty of ['0', '-2', '1.5', 'abc', '100', '']) {
      const res = await buyNow(new Shopper(origin), { variant_id: CUSTOM, ...sizeFields(), qty, item_note: 'should not matter' });
      assert.equal(res.status, 303, `quantity ${JSON.stringify(qty)} answered ${res.status}`);
      assert.equal(new URL(res.location, origin).pathname, PRODUCT_PATH);
      assert.match(errorOf(res.location, origin), /quantity from 1 to 99/);
    }
    // More than exists is refused with how many do.
    const left = await variantStock(CUSTOM);
    const tooMany = await buyNow(new Shopper(origin), { variant_id: CUSTOM, ...sizeFields(), qty: String(left + 1), item_note: 'x' });
    assert.equal(tooMany.status, 303);
    assert.match(errorOf(tooMany.location, origin), new RegExp(`Only ${left} of Note Bracelet available`));
    const tooLong = await buyNow(new Shopper(origin), { variant_id: CUSTOM, ...sizeFields(), qty: '1', item_note: 'x'.repeat(MAX_NOTE + 1) });
    assert.match(errorOf(tooLong.location, origin), /characters or fewer/);
    // A variant is still mandatory, and a sold-out one still cannot be bought.
    assert.match(errorOf((await buyNow(new Shopper(origin), { qty: '1', item_note: 'x' })).location, origin), /choose a Size/);
    assert.equal(errorOf((await buyNow(new Shopper(origin), { variant_id: SOLD_OUT, qty: '1', item_note: 'x' })).location, origin), 'Sold out');
    assert.equal(await ordersCount(), orders);
    assert.equal(await pendingCount(), pending);
  });

  // ─────────────────────────────────────── custom size is its own field
  await step('a custom-size option requires a real measurement, not a note about one', async () => {
    const shopper = new Shopper(origin);
    const add = (fields) =>
      shopper.exchange('/api/cart', {
        method: 'POST',
        fields: { _action: 'add', product_id: P, ...fields },
        ...PARTIAL,
      });

    // No size at all is refused, in the field the form flags.
    const missing = await add({ variant_id: CUSTOM, qty: '1', item_note: 'please gift wrap' });
    assert.equal(missing.status, 422, 'a custom line without a size must be refused');
    assert.equal(missing.headers.get('x-cart-field'), 'custom_size');
    assert.match(missing.text, /wrist size/);
    // A note that merely mentions a size is still not a size field.
    const noteOnly = await add({ variant_id: CUSTOM, qty: '1', item_note: '16.5 cm' });
    assert.equal(noteOnly.status, 422);
    // Garbage and out-of-range values are refused too.
    for (const [size, unit] of [['abc', 'cm'], ['0', 'cm'], ['101', 'cm'], ['', 'cm'], ['16.5', '']]) {
      assert.equal(
        (await add({ variant_id: CUSTOM, qty: '1', custom_size: size, custom_size_unit: unit })).status,
        422,
        `${JSON.stringify(size)} ${JSON.stringify(unit)} was accepted`,
      );
    }
    // A valid one is accepted and recorded on the line.
    assert.equal((await add({ variant_id: CUSTOM, qty: '1', ...sizeFields() })).status, 204);
    assert.equal(Object.keys(shopper.cart.items)[0], `${P}:${CUSTOM}~16.5cm`);
    // Same size merges, a different size is its own line, and the item note is
    // still an independent axis.
    await add({ variant_id: CUSTOM, qty: '2', ...sizeFields() });
    assert.equal(shopper.cart.items[`${P}:${CUSTOM}~16.5cm`], 3);
    assert.equal((await add({ variant_id: CUSTOM, qty: '1', ...sizeFields('17', 'cm') })).status, 204);
    assert.deepEqual(
      Object.entries(shopper.cart.items).sort(),
      [
        [`${P}:${CUSTOM}~16.5cm`, 3],
        [`${P}:${CUSTOM}~17cm`, 1],
      ].sort(),
    );
    assert.equal((await add({ variant_id: CUSTOM, qty: '1', ...sizeFields(), item_note: 'gift' })).status, 204);
    assert.equal(Object.keys(shopper.cart.items).length, 3, 'size and note are separate axes');
    // The drawer shows the measurement with the line, and the size is part of
    // the cart key (never the note text).
    const drawer = text((await shopper.exchange('/partials/cart')).text);
    assert.match(drawer, /16\.5cm/);
    assert.match(drawer, /17cm/);
    // Inches are canonicalised the same way.
    const inches = new Shopper(origin);
    await inches.exchange('/api/cart', {
      method: 'POST',
      fields: { _action: 'add', product_id: P, variant_id: CUSTOM, qty: '1', custom_size: '6.5', custom_size_unit: 'in' },
      ...PARTIAL,
    });
    assert.deepEqual(Object.keys(inches.cart.items), [`${P}:${CUSTOM}~6.5in`]);
  });

  // ───────────────────────────────── in-app /checkout (shipping on) + sizes
  await step('custom size: a measured line pays through; an unmeasured one is refused, never sold as ordinary', async () => {
    await setShipping(true);
    const ADDRESS = { email: 'sized@example.com', name: 'Sized Buyer', line1: '1 Wrist St', line2: '', city: 'Springfield', state: '', postal: '12345', country: 'US' };

    // (a) A measured custom-size line needs no order note and pays straight through.
    const sized = new Shopper(origin);
    await sized.exchange('/api/cart', {
      method: 'POST',
      fields: { _action: 'add', product_id: P, variant_id: CUSTOM, ...sizeFields(), qty: '1', item_note: 'gift wrap' },
      ...PARTIAL,
    });
    const hop2 = await sized.exchange('/api/checkout', { method: 'POST', fields: { source: 'cart', method: 'demo' } });
    const straight = await sized.exchange(hop2.location);
    assert.equal(straight.status, 303, `a measured custom line was held up: ${straight.status}`);
    assert.ok(pathOf(straight.location, origin).startsWith('/pay/otk_'));
    const bySize = await payDemo(sized, straight.location);
    assert.deepEqual(
      (await itemsOf(bySize)).map((row) => [row.name, row.quantity, row.note]),
      [[`Note Bracelet — Customize (${SIZE}${SIZE_UNIT})`, 1, 'gift wrap']],
    );
    assert.deepEqual(await query(`SELECT note FROM checkout_notes WHERE order_public_id = '${bySize}'`), []);

    // (b) A cart saved before the size field existed (custom line, no size) is
    // NEVER paid for as an ordinary item. Checkout sends the shopper back to the
    // cart with a message naming the line, and an order note cannot substitute.
    const unsized = new Shopper(origin);
    unsized.cookies.set(
      'cart',
      encodeURIComponent(JSON.stringify({ v: 2, items: { [`${P}:${CUSTOM}`]: 2 } })),
    );
    assert.equal((await unsized.exchange('/partials/cart-count')).text, '{"count":2}');
    const ordersBefore = await ordersCount();

    // The cart itself flags the line, so the shopper can fix it before paying.
    const cartPage = text((await unsized.exchange('/cart')).text);
    assert.match(cartPage, /no wrist size|缺少手围尺寸/i);
    assert.match(cartPage, /Remove it|删除此行/i);

    // Checkout refuses, points back at the cart, and never writes an order.
    const refused = await unsized.exchange('/api/checkout', { method: 'POST', fields: { source: 'cart', method: 'demo' } });
    assert.equal(refused.status, 303);
    assert.equal(new URL(refused.location, origin).pathname, '/cart');
    assert.match(errorOf(refused.location, origin), /wrist size/i);
    assert.equal(await ordersCount(), ordersBefore, 'an unsized custom line must not become an order');

    // The in-app step refuses it the same way (no order note can stand in).
    const inApp = await unsized.exchange('/checkout', { method: 'POST', fields: { method: 'demo', order_note: '17 cm wrist', ...ADDRESS } });
    assert.equal(inApp.status, 303);
    assert.equal(new URL(inApp.location, origin).pathname, '/cart');
    assert.match(errorOf(inApp.location, origin), /wrist size/i);
    assert.equal(await ordersCount(), ordersBefore);

    // Express (cart source) refuses too.
    const viaExpress = await unsized.exchange('/express');
    assert.equal(viaExpress.status, 303);
    assert.equal(new URL(viaExpress.location, origin).pathname, '/cart');
    assert.match(errorOf(viaExpress.location, origin), /wrist size/i);
  });

  await step('Buy now → /api/checkout → /checkout hop: the note rides the redirect without entering the URL', async () => {
    // The hop a hand-built Buy-now form takes when the chosen rail needs the
    // in-app address step: /api/checkout cannot render, so it redirects.
    const buyer = new Shopper(origin);
    const before = await ordersCount();
    const hop = await buyer.exchange('/api/checkout', {
      method: 'POST',
      fields: { product_id: P, variant_id: CUSTOM, ...sizeFields(), qty: '2', item_note: 'Wrist 19 cm', method: 'demo' },
    });
    assert.equal(hop.status, 303, `the hop answered ${hop.status}: ${hop.text.slice(0, 200)}`);
    const landed = new URL(hop.location, origin);
    assert.equal(landed.pathname, '/checkout');
    assert.equal(landed.searchParams.get('qty'), '2');
    assert.equal(landed.searchParams.get('size'), `${SIZE}${SIZE_UNIT}`);
    assert.ok(!decodeURIComponent(hop.location).includes('Wrist'), 'the note must not be in the redirect URL');
    assert.ok(hop.headers.getSetCookie().some((raw) => raw.startsWith('express_note=')));
    const straight = await buyer.exchange(hop.location);
    assert.equal(straight.status, 303, `a noted custom line was held up for an order note: ${straight.status}`);
    assert.ok(pathOf(straight.location, origin).startsWith('/pay/otk_'));
    const orderPublicId = await payDemo(buyer, straight.location);
    assert.deepEqual((await itemsOf(orderPublicId)).map((row) => [row.quantity, row.note]), [[2, 'Wrist 19 cm']]);
    assert.equal(await ordersCount(), before + 1);
  });

  await step('express → /checkout direct post keeps the quantity and the note', async () => {
    // The express page posts straight to /checkout for rails that need an
    // address; its fields must carry the line unchanged through that page.
    const buyer = new Shopper(origin);
    const before = await ordersCount();
    const first = await buyer.exchange('/checkout', {
      method: 'POST',
      fields: { method: 'demo', product_id: P, variant_id: SMALL, qty: '4', item_note: 'Wrapped separately', checkout_start: '1', order_note: '' },
    });
    assert.equal(first.status, 303, `the in-app step answered ${first.status}`);
    assert.ok(pathOf(first.location, origin).startsWith('/pay/otk_'));
    const orderPublicId = await payDemo(buyer, first.location);
    assert.deepEqual(
      (await itemsOf(orderPublicId)).map((row) => [row.name, row.quantity, row.note]),
      [['Note Bracelet — Small', 4, 'Wrapped separately']],
    );
    assert.equal(await variantStock(SMALL), 4);
    // A custom line without a size is sent back for the measurement — the page
    // never holds a half-built order that no merchant could make.
    const held = await new Shopper(origin).exchange('/checkout', {
      method: 'POST',
      fields: { method: 'demo', product_id: P, variant_id: CUSTOM, qty: '2', checkout_start: '1', order_note: '' },
    });
    assert.equal(held.status, 303);
    assert.equal(new URL(held.location, origin).pathname, PRODUCT_PATH);
    assert.match(errorOf(held.location, origin), /wrist size/i);
    assert.equal(await ordersCount(), before + 1);
  });

  // ───────────────────────────────────────────────────────────── JSON API
  const SHIP_TO = { email: 'agent@example.com', name: 'Agent Buyer', line1: '3 Wrist St', city: 'Springfield', postal: '12345', country: 'US' };
  const jsonCheckout = (shopper, body) => shopper.exchange('/api/checkout', { method: 'POST', json: body });

  await step('JSON checkout: a per-item note is accepted, echoed, and stored on its line', async () => {
    const before = await ordersCount();
    const markup = '<b>not markup</b> & more';
    const buyer = new Shopper(origin);
    const res = await jsonCheckout(buyer, {
      items: [
        { product_id: P, quantity: 2, variant_id: CUSTOM, custom_size: SIZE, custom_size_unit: SIZE_UNIT, note: 'JSON note A' },
        { product_id: P, quantity: 1, variant_id: SMALL, note: markup },
        { product_id: P, quantity: 1, variant_id: SMALL },
      ],
      method: 'demo',
      ship_to: SHIP_TO,
    });
    assert.equal(res.status, 200, `JSON checkout answered ${res.status}: ${res.text.slice(0, 300)}`);
    const body = JSON.parse(res.text);
    assert.deepEqual(
      body.items.map((item) => [item.name, item.quantity, item.note ?? null]),
      [
        [`Note Bracelet — Customize (${SIZE}${SIZE_UNIT})`, 2, 'JSON note A'],
        ['Note Bracelet — Small', 1, markup],
        ['Note Bracelet — Small', 1, null],
      ],
    );
    assert.equal(await ordersCount(), before);
    // The shopper's page renders the note as text.
    const payPath = onThisWorker(body.checkout_url, origin);
    const payRes = await buyer.exchange(payPath);
    assert.equal(payRes.status, 200, `pay page ${body.checkout_url} answered ${payRes.status}`);
    const payPage = text(payRes.text);
    assert.match(payPage, /Item note: JSON note A/);
    assert.doesNotMatch((await buyer.exchange(payPath)).text, /<b>not markup/);
    const approve = await buyer.exchange(payPath, { method: 'POST', fields: { outcome: 'approve', email: 'agent@example.com' } });
    assert.equal(approve.status, 303);
    const confirmation = (await buyer.exchange(approve.location)).text;
    assert.match(text(confirmation), /Item note: JSON note A/);
    assert.doesNotMatch(confirmation, /<b>not markup/);
    assert.match(confirmation, /&lt;b&gt;not markup&lt;\/b&gt; &amp; more/);
    assert.deepEqual(
      (await itemsOf(body.order_public_id)).map((row) => [row.quantity, row.note]),
      [[2, 'JSON note A'], [1, markup], [1, null]],
    );
  });

  await step('JSON checkout: bad notes and quantities are 400s that name the line', async () => {
    const post = (item, extra = {}) => jsonCheckout(new Shopper(origin), { items: [item], method: 'demo', ...extra });
    const tooLong = await post({ product_id: P, quantity: 1, variant_id: SMALL, note: 'x'.repeat(MAX_NOTE + 1) });
    assert.equal(tooLong.status, 400);
    assert.match(JSON.parse(tooLong.text).error, /"note" for "note-bracelet"/);
    assert.equal((await post({ product_id: P, quantity: 1, variant_id: SMALL, note: 42 })).status, 400);
    for (const quantity of [0, -1, 1.5, 'abc', null]) {
      const bad = await post({ product_id: P, quantity, variant_id: SMALL });
      assert.equal(bad.status, 400, `quantity ${JSON.stringify(quantity)} answered ${bad.status}`);
      assert.match(JSON.parse(bad.text).error, /Invalid quantity/);
    }
    // A blank note is simply no note.
    assert.equal((await post({ product_id: P, quantity: 1, variant_id: SMALL, note: '   ' }, { ship_to: SHIP_TO })).status, 200);
  });

  await step('JSON checkout: a custom-size line needs its own size, not a note that mentions one', async () => {
    const post = (item, extra = {}) =>
      jsonCheckout(new Shopper(origin), { items: [item], method: 'demo', ship_to: SHIP_TO, ...extra });
    const missing = await post({ product_id: P, quantity: 1, variant_id: CUSTOM });
    assert.equal(missing.status, 400, 'an unsized custom line must be refused');
    assert.match(JSON.parse(missing.text).error, /custom_size/);
    // A note is not a measurement — that was exactly the bug this closes.
    const noteOnly = await post({ product_id: P, quantity: 1, variant_id: CUSTOM, note: 'Wrist 20 cm' });
    assert.equal(noteOnly.status, 400, 'a note alone must not stand in for a size');
    assert.match(JSON.parse(noteOnly.text).error, /custom_size/);
    // A real size is accepted (either as number + unit or the encoded value).
    const onTheLine = await post({ product_id: P, quantity: 1, variant_id: CUSTOM, custom_size: '20', custom_size_unit: 'cm' });
    assert.equal(onTheLine.status, 200, `a sized line was refused: ${onTheLine.text.slice(0, 200)}`);
    assert.equal(JSON.parse(onTheLine.text).items[0].note, undefined);
    assert.match(JSON.parse(onTheLine.text).items[0].name, /\(20cm\)$/);
    // The encoded form is accepted too (a step re-sending a value it validated).
    const encoded = await post({ product_id: P, quantity: 1, variant_id: CUSTOM, custom_size: '7in' });
    assert.equal(encoded.status, 200, `the encoded size was refused: ${encoded.text.slice(0, 200)}`);
    assert.match(JSON.parse(encoded.text).items[0].name, /\(7in\)$/);
    assert.equal((await post({ product_id: P, quantity: 1, variant_id: SMALL })).status, 200, 'ordinary lines never need one');
  });

  await step('orders stayed paid-only, and every line kept the note it was given', async () => {
    // Nothing unpaid ever reaches `orders`: every row there is a paid order.
    const statuses = await query('SELECT status, COUNT(*) AS n FROM orders GROUP BY status');
    assert.deepEqual(statuses.map((row) => row.status), ['paid']);
    // Six orders were paid above: 3 + 1 + 1 + 1 + 1 + 3 lines, of which
    // 2 + 1 + 1 + 1 + 1 + 2 carried a note. A line that lost its note on the way,
    // or gained one, would move one of these two numbers. (The unsized cart from
    // before the size field is refused, so it contributes no order at all.)
    const notes = await query('SELECT COUNT(*) AS total, SUM(note IS NOT NULL) AS noted FROM order_items');
    assert.equal(notes[0].total, 10, 'every item row of every paid order');
    assert.equal(notes[0].noted, 8, 'and exactly the lines that carried a note');
    // The unpaid checkouts (JSON, never approved) hold their stock but wrote no
    // order: their reservations are active, their order count is zero.
    const unpaid = await query(
      `SELECT COUNT(*) AS n FROM pending_payments WHERE status = 'pending'`,
    );
    assert.ok(unpaid[0].n >= 3, `expected the unapproved JSON checkouts to be pending, found ${unpaid[0].n}`);
    assert.equal(statuses[0].n, 6);
  });

  await step('every response was a real answer, never a 500', async () => {
    const failures = observed.filter((entry) => entry.status >= 500);
    assert.equal(
      failures.length,
      0,
      `server errors: ${failures.map((f) => `${f.method} ${f.path} → ${f.status}`).join(', ')}`,
    );
    assert.ok(observed.length > 120, `only ${observed.length} responses were observed`);
  });

  console.log(
    `\nItem notes integration passed: ${steps.length} checks, ${observed.length} HTTP responses, ` +
      `${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
  );
} catch (error) {
  console.error(`\nItem notes integration FAILED: ${error.message}`);
  if (error.expected !== undefined || error.actual !== undefined) {
    console.error(`  expected: ${JSON.stringify(error.expected)}\n  actual:   ${JSON.stringify(error.actual)}`);
  }
  dumpLogs();
  process.exitCode = 1;
} finally {
  const cleanupStarted = performance.now();
  try {
    await d1Runtime?.dispose();
  } finally {
    await stopWorker();
    // Windows may briefly retain the cache directory after workerd exits.
    if (stateDir) await rm(stateDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  reportTiming('Close local D1 and Worker and remove state', cleanupStarted);
  console.log(`[item-notes] D1 fixture and verification operations: ${d1Timing.calls} in ${seconds(d1Timing.ms)}`);
  console.log(`[item-notes] HTTP I/O: ${httpTiming.attempts} attempts, ${httpTiming.failures} fetch failures, ${seconds(httpTiming.ms)}`);
}
