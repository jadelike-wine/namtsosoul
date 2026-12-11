import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  adminCookie,
  assertBuiltArtifactIsFresh,
  dumpLogs,
  freePort,
  observed,
  postForm,
  purgeFailureLines,
  request,
  requireRow,
  seedCleanStore,
  startWorker,
  stopWorker,
  warnCodes,
} from '../helpers/wrangler-admin.mjs';

/**
 * Admin product writes over real HTTP, against the BUILT Worker.
 *
 * The bug this pins: a product POST used to answer with a bare 500 AFTER its D1
 * row had committed — the cache purge threw and the local runtime has no purge
 * plane at all. Create and delete therefore looked like failures but had already
 * happened, so the merchant's obvious next move (submit again) created a
 * duplicate.
 *
 * The test asserts only what a merchant or an operator can observe:
 *   - the POST's status and Location (which `?warn=` code it carries),
 *   - whether the product is really there afterwards (admin list + storefront),
 *   - the banner the redirect lands on,
 *   - the structured `workers_cache_purge_failed` line in the Worker log,
 *   - and that no response in either phase is a 500.
 *
 * Both phases boot the same built artifact, sequentially, against one isolated
 * state directory (`mkdtemp`, never `.wrangler/state`):
 *   1. the committed config (CACHE_ENABLED="false") → purging is SKIPPED;
 *   2. `--var CACHE_ENABLED:true` → caching is on but this runtime cannot purge,
 *      so the write must still land and the merchant must be told the cache was
 *      not refreshed.
 *
 * The admin gate is live in a built Worker (import.meta.env.DEV is false), so
 * requests authenticate the way the app does it: a real `admin_password_hash`
 * row in D1 plus an `admin_session` cookie signed with the Worker's AUTH_SECRET.
 * The plumbing lives in test/helpers/wrangler-admin.mjs.
 *
 * Build first (`npx astro build`, or `npm run test:d1`); this script boots the
 * artifact and never builds it.
 */

const ADMIN_PASSWORD = 'integration-admin-password';
const AUTH_SECRET = 'integration-secret';

const steps = [];
async function step(name, fn) {
  await fn();
  steps.push(name);
  console.log(`  ✓ ${name}`);
}

let stateDir = null;
const startedAt = Date.now();

try {
  assertBuiltArtifactIsFresh();

  stateDir = await mkdtemp(path.join(os.tmpdir(), 'minshop-admin-writes.'));
  console.log(`state dir: ${stateDir}`);

  const passwordHash = await seedCleanStore(stateDir, ADMIN_PASSWORD);
  const cookie = await adminCookie({ authSecret: AUTH_SECRET, passwordHash });
  const port = await freePort();

  // ---------------------------------------------------------------- phase 1
  // Committed config: CACHE_ENABLED="false" → nothing is cached, so a content
  // write must not attempt a purge, must not warn, and must never 500.
  const off = await startWorker({ stateDir, port, authSecret: AUTH_SECRET, label: 'cache-off' });
  const OFF_NAME = 'Integration Cache Off';
  const OFF_RENAMED = 'Integration Cache Off Saved';
  let offRow;

  await step('cache off: create → 303 to /admin/products with no warn', async () => {
    const res = await postForm(off.origin, '/api/admin/products', cookie, {
      name: OFF_NAME,
      price: '12.34',
      stock: '3',
      currency: 'usd',
      active: 'on',
    });
    assert.equal(res.status, 303, `create answered ${res.status}, expected 303`);
    assert.ok(res.location, 'create answered 303 without a Location header');
    assert.equal(warnCodes(res.location, off.origin).length, 0, `create warned: ${res.location}`);
    assert.equal(
      new URL(res.location, off.origin).pathname,
      '/admin/products',
      `create redirected to ${res.location}`,
    );
  });

  await step('cache off: the product is in the admin list and on the storefront', async () => {
    const list = await request(off.origin, '/admin/products', { headers: { cookie } });
    assert.equal(list.status, 200, `admin list answered ${list.status}`);
    offRow = requireRow(list.text, OFF_NAME, 'after create');
    assert.ok(
      !list.text.includes('data-admin-warnings'),
      'the admin list rendered a warning banner for a clean create',
    );
    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.equal(storefront.status, 200, `storefront page answered ${storefront.status}`);
    assert.ok(storefront.text.includes(OFF_NAME), 'the storefront page did not render the product');
  });

  await step('cache off: update → 303 with no warn, change visible', async () => {
    const res = await postForm(off.origin, `/api/admin/products/${offRow.publicId}`, cookie, {
      name: OFF_RENAMED,
      price: '15.00',
      stock: '4',
      currency: 'usd',
      active: 'on',
    });
    assert.equal(res.status, 303, `update answered ${res.status}, expected 303`);
    assert.equal(warnCodes(res.location, off.origin).length, 0, `update warned: ${res.location}`);
    const list = await request(off.origin, '/admin/products', { headers: { cookie } });
    assert.ok(
      list.text.includes(OFF_RENAMED),
      'the renamed product is missing from the admin list',
    );
  });

  await step('cache off: delete → 303 with no warn and the product is gone', async () => {
    const res = await postForm(off.origin, `/api/admin/products/${offRow.publicId}`, cookie, {
      _action: 'delete',
    });
    assert.equal(res.status, 303, `delete answered ${res.status}, expected 303`);
    assert.equal(warnCodes(res.location, off.origin).length, 0, `delete warned: ${res.location}`);
    const list = await request(off.origin, '/admin/products', { headers: { cookie } });
    assert.ok(!list.text.includes(OFF_RENAMED), 'the deleted product is still in the admin list');
    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.equal(storefront.status, 404, `deleted product storefront answered ${storefront.status}`);
  });

  await step('cache off: no workers_cache_purge_failed line was logged', async () => {
    const lines = await purgeFailureLines(off.logPath);
    assert.deepEqual(
      lines,
      [],
      `caching is off, so no purge should have been attempted, but the log has ${lines.length}`,
    );
    assert.ok(
      !readFileSync(off.logPath, 'utf8').includes('workers_cache_purge_failed'),
      'the worker log mentions workers_cache_purge_failed while caching is off',
    );
  });

  await stopWorker();

  // ---------------------------------------------------------------- phase 2
  // CACHE_ENABLED=true: the Worker believes responses are cached, but this
  // runtime has no purge plane. The write still commits — which is the whole
  // point — and the merchant is told only that the cache is stale.
  const on = await startWorker({
    stateDir,
    port,
    authSecret: AUTH_SECRET,
    cacheEnabled: true,
    label: 'cache-on',
  });
  const ON_NAME = 'Integration Cache On';
  const ON_RENAMED = 'Integration Cache On Saved';
  const BANNER_NAME = 'Integration Cache On Banner';
  let onRow;

  await step('cache on: create → 303 carrying warn=cache-not-refreshed', async () => {
    const res = await postForm(on.origin, '/api/admin/products', cookie, {
      name: ON_NAME,
      price: '9.99',
      stock: '2',
      currency: 'usd',
      active: 'on',
    });
    assert.equal(res.status, 303, `create answered ${res.status}, expected 303`);
    assert.ok(res.location, 'create answered 303 without a Location header');
    assert.deepEqual(
      warnCodes(res.location, on.origin),
      ['cache-not-refreshed'],
      `create Location was ${res.location}`,
    );
    assert.ok(
      new URL(res.location, on.origin).pathname.startsWith('/admin/products'),
      `create redirected to ${res.location}`,
    );
  });

  await step('cache on: the create COMMITTED — product listed and live', async () => {
    const list = await request(on.origin, '/admin/products', { headers: { cookie } });
    assert.equal(list.status, 200, `admin list answered ${list.status}`);
    onRow = requireRow(list.text, ON_NAME, 'after cache-on create');
    const storefront = await request(on.origin, `/products/${onRow.slug}`);
    assert.equal(
      storefront.status,
      200,
      `the product was announced as saved but its storefront page answered ${storefront.status}`,
    );
  });

  await step('cache on: the redirect target explains the cache was not cleared', async () => {
    const res = await postForm(on.origin, '/api/admin/products', cookie, {
      name: BANNER_NAME,
      price: '1.00',
      stock: '1',
      currency: 'usd',
      active: 'on',
    });
    assert.equal(res.status, 303, `create answered ${res.status}, expected 303`);
    const target = new URL(res.location, on.origin);
    assert.deepEqual(warnCodes(res.location, on.origin), ['cache-not-refreshed']);

    const page = await request(on.origin, `${target.pathname}${target.search}`, {
      headers: { cookie },
    });
    assert.equal(page.status, 200, `the warning page answered ${page.status}`);
    assert.ok(page.text.includes('data-admin-warnings'), 'the banner attribute is missing');
    assert.ok(page.text.includes('role="alert"'), 'the banner is not an alert');
    assert.ok(
      page.text.includes('Saved, but the storefront cache was not cleared'),
      'the banner does not say the cache was not cleared',
    );
    assert.ok(
      page.text.includes('cached copy of the storefront'),
      'the banner does not explain what shoppers will keep seeing',
    );
    assert.ok(
      page.text.includes('Do not save this again'),
      'the banner does not tell the merchant to stop re-saving',
    );

    // Leave no banner fixture behind.
    const list = await request(on.origin, '/admin/products', { headers: { cookie } });
    const extra = requireRow(list.text, BANNER_NAME, 'banner fixture cleanup');
    await postForm(on.origin, `/api/admin/products/${extra.publicId}`, cookie, {
      _action: 'delete',
    });
  });

  await step('cache on: update → 303 carrying warn=cache-not-refreshed', async () => {
    const res = await postForm(on.origin, `/api/admin/products/${onRow.publicId}`, cookie, {
      name: ON_RENAMED,
      price: '11.50',
      stock: '5',
      currency: 'usd',
      active: 'on',
    });
    assert.equal(res.status, 303, `update answered ${res.status}, expected 303`);
    assert.deepEqual(
      warnCodes(res.location, on.origin),
      ['cache-not-refreshed'],
      `update Location was ${res.location}`,
    );
    const list = await request(on.origin, '/admin/products', { headers: { cookie } });
    assert.ok(
      list.text.includes(ON_RENAMED),
      'the update was announced with only a cache warning, but the rename did not land',
    );
  });

  await step('cache on: delete → 303 carrying warn=cache-not-refreshed and it is gone', async () => {
    const res = await postForm(on.origin, `/api/admin/products/${onRow.publicId}`, cookie, {
      _action: 'delete',
    });
    assert.equal(res.status, 303, `delete answered ${res.status}, expected 303`);
    assert.deepEqual(
      warnCodes(res.location, on.origin),
      ['cache-not-refreshed'],
      `delete Location was ${res.location}`,
    );
    const list = await request(on.origin, '/admin/products', { headers: { cookie } });
    assert.ok(!list.text.includes(ON_RENAMED), 'the delete warned but the product is still listed');
    const storefront = await request(on.origin, `/products/${onRow.slug}`);
    assert.equal(storefront.status, 404, `deleted product storefront answered ${storefront.status}`);
  });

  await step('cache on: a structured workers_cache_purge_failed line was logged', async () => {
    const lines = await purgeFailureLines(on.logPath);
    assert.ok(
      lines.length > 0,
      'caching is on and the purge API is absent locally, but no workers_cache_purge_failed line was logged',
    );
    for (const line of lines) {
      assert.equal(line.event, 'workers_cache_purge_failed', 'unexpected event name in the log');
      assert.equal(typeof line.mode, 'string', 'the log line has no `mode` field');
      assert.ok(line.mode.length > 0, 'the log line has an empty `mode` field');
      assert.ok('errors' in line, 'the log line carries no `errors` detail');
    }
  });

  // ------------------------------------------------------------- both phases
  await step('no response in either phase was a 500', async () => {
    const failures = observed.filter((entry) => entry.status >= 500);
    assert.equal(
      failures.length,
      0,
      `server errors: ${failures.map((f) => `${f.method} ${f.path} → ${f.status}`).join(', ')}`,
    );
    assert.ok(observed.length > 10, `only ${observed.length} responses were observed`);
  });

  console.log(
    `\nAdmin write integration passed: ${steps.length} checks, ${observed.length} HTTP responses, ` +
      `${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
  );
} catch (error) {
  console.error(`\nAdmin write integration FAILED: ${error.message}`);
  dumpLogs();
  process.exitCode = 1;
} finally {
  await stopWorker();
  if (stateDir) await rm(stateDir, { recursive: true, force: true });
}
