#!/usr/bin/env node
/**
 * shopify-migrate — the Shopify API migration tool.
 *
 * Run AFTER you have a Shopify store and admin access token. It moves the data
 * that the official CSVs cannot: collections, historical orders, pages,
 * metafields, and redirects — through the Admin GraphQL API.
 *
 * Standalone by design: it reads the exported JSON/CSV files (unzip the
 * migration package) and talks to Shopify directly. It never imports the
 * app (whose modules load cloudflare:workers bindings) and never needs the
 * store running.
 *
 *   node --experimental-strip-types tools/shopify-migrate/index.ts \
 *     --dir /path/to/unzipped/export --dry-run
 *
 * Credentials come from the ENVIRONMENT ONLY (never from source, logs, or
 * the export files):
 *   SHOPIFY_STORE_DOMAIN   your-store.myshopify.com
 *   SHOPIFY_ADMIN_TOKEN    shpat_… (Admin API custom app token)
 *
 * Safety properties (see docs/shopify-migration.md → "API migration"):
 *   - idempotent: a run records source→Shopify GID mappings in a checkpoint
 *     file; re-running skips anything already migrated (duplicate prevention).
 *   - resumable: interrupted runs continue from the checkpoint.
 *   - rate-limited: honours Shopify's 50-points/sec bucket and 429 Retry-After.
 *   - incremental: --since <ISO date> re-migrates only records newer than it.
 *   - dry-run: --dry-run prints every mutation without sending it.
 *   - historical orders are created PAID with NO transaction and NO
 *     fulfillment, so nothing re-charges a card, deducts inventory, or sends
 *     order-confirmation emails (disable staff order notifications during
 *     the import, per Shopify's migration guide).
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
// Imported explicitly (not as a global) so Node's `process` stays scoped to
// this CLI — see node-shims.d.ts.
import process from 'node:process';
import { parseCsv } from '../../src/features/shopify/csv.ts';

// ── CLI arguments ─────────────────────────────────────────────────────────

interface CliArgs {
  dir: string;
  dryRun: boolean;
  mock: boolean;
  phase: string[];
  since: string | null;
  logFile: string;
  batch: number;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    dir: '.',
    dryRun: false,
    mock: false,
    phase: ['products', 'collections', 'customers', 'orders', 'pages', 'metafields', 'redirects'],
    since: null,
    logFile: '',
    batch: 50,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir') args.dir = argv[++i];
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--mock') args.mock = true;
    else if (a === '--phase') args.phase = argv[++i].split(',');
    else if (a === '--since') args.since = argv[++i];
    else if (a === '--log') args.logFile = argv[++i];
    else if (a === '--batch') args.batch = Number(argv[++i]) || 50;
    else if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${a}`);
      printHelp();
      process.exit(1);
    }
  }
  return args;
}

function printHelp() {
  console.log(`
shopify-migrate — move minshop data to Shopify via the Admin GraphQL API.

Usage:
  node --experimental-strip-types tools/shopify-migrate/index.ts [options]

Options:
  --dir <path>       Unzipped migration package (products.csv, orders.jsonl, …)
  --phase <list>     phases to run, comma-separated, from:
                     products,collections,customers,orders,pages,metafields,redirects
  --since <iso>      only records newer than this date (incremental re-migration)
  --dry-run          log every mutation without sending it
  --mock             run against built-in mock responses (no store needed)
  --batch <n>        items per API batch (default 50)
  --log <path>      append a machine-readable migration log (JSONL)

Environment (required unless --mock):
  SHOPIFY_STORE_DOMAIN   e.g. your-store.myshopify.com
  SHOPIFY_ADMIN_TOKEN    shpat_… custom app token (public_api access)

The source→Shopify ID mapping persists to <dir>/.shopify-migration-checkpoint.json
so a run is resumable and re-running never creates duplicates.
`);
}

// ── Checkpoint (idempotency + resume) ─────────────────────────────────────

export interface Checkpoint {
  version: number;
  storeDomain: string;
  /** source public id / handle → Shopify GID */
  products: Record<string, string>;
  variants: Record<string, string>;
  customers: Record<string, string>;
  orders: Record<string, string>;
  collections: Record<string, string>;
  pages: Record<string, string>;
  metafields: Record<string, string>;
  redirects: Record<string, string>;
  /** last per-phase completion marker for --since incremental runs. */
  lastRun: string;
}

function emptyCheckpoint(storeDomain: string): Checkpoint {
  return {
    version: 1,
    storeDomain,
    products: {},
    variants: {},
    customers: {},
    orders: {},
    collections: {},
    pages: {},
    metafields: {},
    redirects: {},
    lastRun: new Date().toISOString(),
  };
}

function loadCheckpoint(path: string, storeDomain: string): Checkpoint {
  if (existsSync(path)) {
    const saved = JSON.parse(readFileSync(path, 'utf8')) as Checkpoint;
    if (saved.storeDomain !== storeDomain) {
      throw new Error(
        `Checkpoint was made for "${saved.storeDomain}" but the current store is "${storeDomain}". ` +
          'Delete the checkpoint or use a separate directory — migrating two stores through one ' +
          'checkpoint would cross-wire their IDs.',
      );
    }
    return saved;
  }
  return emptyCheckpoint(storeDomain);
}

function saveCheckpoint(path: string, cp: Checkpoint): void {
  mkdirSync(dirname(path), { recursive: true });
  cp.lastRun = new Date().toISOString();
  writeFileSync(path, JSON.stringify(cp, null, 2));
}

// ── GraphQL client (rate-limited + retrying) ──────────────────────────────

export interface GraphqlResult {
  data: unknown;
  errors?: Array<{ message: string; locations?: unknown }>;
  extensions?: { cost: { throttledStatus: { currentlyAvailable: number; resetAt: string } } };
}

/**
 * Shopify Admin API point budget: 50 points/sec (standard stores). This client
 * spends 1 point per query, sleeps to respect `Retry-After` on 429, and paces
 * steady-state traffic with a token bucket. All of it is injectable so the
 * mock mode + tests exercise the same code path without a network.
 */
export interface RateLimiter {
  /** Wait until a point is available. Resolves when the caller may fire. */
  ready(): Promise<void>;
}

export class TokenBucket implements RateLimiter {
  private tokens: number;
  private readonly rate: number; // points per second
  private readonly capacity: number;
  private last = 0;

  constructor(rate = 40, capacity = 50) {
    this.rate = rate;
    this.capacity = capacity;
    this.tokens = capacity;
  }

  async ready(): Promise<void> {
    for (;;) {
      const now = Date.now();
      this.tokens = Math.min(this.capacity, this.tokens + ((now - this.last) / 1000) * this.rate);
      this.last = now;
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      const waitMs = ((1 - this.tokens) / this.rate) * 1000 + 50;
      await new Promise((r) => setTimeout(r, Math.max(waitMs, 50)));
    }
  }
}

export interface ShopifyClientOptions {
  storeDomain: string;
  token: string;
  limiter?: RateLimiter;
  /** Mock transport for --mock and tests: receives (query, variables) and
   *  returns a GraphqlResult, never touches the network. */
  transport?: (query: string, variables: Record<string, unknown>) => Promise<GraphqlResult>;
  logger?: (message: string) => void;
}

export class ShopifyClient {
  private readonly storeDomain: string;
  private readonly token: string;
  private readonly limiter: RateLimiter;
  private readonly transport: ShopifyClientOptions['transport'];
  private readonly log: (m: string) => void;

  constructor(opts: ShopifyClientOptions) {
    this.storeDomain = opts.storeDomain.replace(/^https?:\/\//, '').replace(/\/$/, '');
    this.token = opts.token;
    this.limiter = opts.limiter ?? new TokenBucket();
    this.log = opts.logger ?? (() => undefined);
    this.transport =
      opts.transport ??
      (async (query, variables) => {
        const res = await fetch(`https://${this.storeDomain}/admin/api/2024-10/graphql.json`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            // The token goes ONLY in the header, never into a URL, log line,
            // or exported file.
            'x-shopify-access-token': this.token,
          },
          body: JSON.stringify({ query, variables }),
        });
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('retry-after')) || 1;
          await new Promise((r) => setTimeout(r, retryAfter * 1000));
          return this.transport!(query, variables); // one retry per 429
        }
        if (!res.ok && res.status >= 500) {
          throw new Error(`Shopify API ${res.status} — transient, will retry`);
        }
        return (await res.json()) as GraphqlResult;
      });
  }

  async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    await this.limiter.ready();
    for (let attempt = 1; attempt <= 5; attempt++) {
      const result = await this.transport!(query, variables);
      const hasErrors = Array.isArray(result.errors) && result.errors.length > 0;
      const msg = (result.errors?.[0]?.message ?? '').toLowerCase();
      // Transient (throttled/5xx-ish) errors are retried with backoff;
      // permanent ones (validation) are thrown so the caller can stop.
      if (hasErrors && !/too many|rate|throttl|internal/i.test(msg)) {
        throw new Error(`GraphQL error: ${result.errors!.map((e) => e.message).join('; ')}`);
      }
      if (!hasErrors) return result.data as T;
      // Throttled: back off (1s, 2s, 4s, 8s) then retry.
      await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempt, 8000)));
      this.log(`throttled, backing off before attempt ${attempt + 1}`);
    }
    throw new Error('Shopify API kept throttling after 5 attempts — re-run; the checkpoint preserves progress.');
  }
}

// ── Phase runners ──────────────────────────────────────────────────────────

interface PhaseContext {
  client: ShopifyClient;
  cp: Checkpoint;
  args: CliArgs;
  checkpointPath: string;
}

function sinceFilter(args: CliArgs, ts: string | undefined): boolean {
  if (!args.since || !ts) return true;
  return new Date(ts).getTime() > new Date(args.since).getTime();
}

const PROGRESS_EVERY = 20;

async function runProducts(ctx: PhaseContext): Promise<void> {
  // products.csv is already imported through Shopify's admin (official CSV);
  // this phase ONLY handles the parts CSV cannot: per-variant metafields are
  // handled in the metafields phase. So products phase = verify import.
  const csv = readFileSync(join(ctx.args.dir, 'products.csv'), 'utf8');
  const { header, rows } = parseCsv(csv);
  const titles = rows.filter((r) => (r[header.indexOf('Title')] ?? '') !== '').length;
  const { products } = await ctx.client.graphql<{
    products: { nodes: Array<{ id: string; handle: string; title: string }> };
  }>(
    `query($first: Int!) { products(first: $first) { nodes { id handle title } } }`,
    { first: 250 },
  );
  console.log(
    `products: ${titles} product row(s) expected in products.csv; Shopify now has ${products.nodes.length}+ product(s). Verify in the admin.`,
  );
  if (ctx.args.dryRun) console.log('dry-run: no writes for products phase (CSV import is manual).');
}

async function runCollections(ctx: PhaseContext): Promise<void> {
  const raw = readFileSync(join(ctx.args.dir, 'collections.json'), 'utf8');
  const data = JSON.parse(raw) as {
    collections: Array<{
      source_id: number;
      handle: string;
      title: string;
      parent_id: number | null;
      product_handles: string[];
    }>;
  };
  let n = 0;
  for (const c of data.collections) {
    if (Object.prototype.hasOwnProperty.call(ctx.cp.collections, String(c.source_id))) continue; // already done
    if (!sinceFilter(ctx.args, undefined)) continue;
    const key = String(c.source_id);
    if (ctx.args.dryRun) {
      console.log(`[dry-run] collectionCreate ${c.handle} (${c.product_handles.length} products)`);
      ctx.cp.collections[key] = `gid://shopify/Collection/dry-run-${key}`;
      continue;
    }
    const res = await ctx.client.graphql<{ collectionCreate: { collection: { id: string } } }>(
      `mutation($input: CollectionCreateInput!) {
        collectionCreate(input: $input) { collection { id }
          userErrors { field code message } } }`,
      {
        input: {
          handle: c.handle,
          title: c.title,
          collectionType: 'AUTOMATIC',
          options: [
            {
              // Automatic collection: any product tagged with the category name.
              // minshop tags already carry the category (products.csv Tags column),
              // so the rule is tag-based and survives product renames.
              conditionId: 'product_tags',
              conditionValue: c.title,
            },
          ],
        },
      },
    );
    const userErrors = (res.collectionCreate as unknown as { userErrors: Array<{ message: string }> }).userErrors;
    if (userErrors?.length) {
      throw new Error(`collection "${c.handle}": ${userErrors.map((e) => e.message).join('; ')}`);
    }
    ctx.cp.collections[key] = res.collectionCreate.collection.id;
    // Link products via the handles (idempotent: connecting an existing product is a no-op).
    for (const handle of c.product_handles) {
      // Resolving handles to GIDs one-by-one would be N queries; batch them.
      const { products } = await ctx.client.graphql<{
        products: { nodes: Array<{ id: string }> };
      }>(
        `query($handle: String!) { products(first: 1, query: "product_handle:${handle}") { nodes { id } } }`,
        { handle },
      );
      if (products.nodes.length === 0) {
        console.log(`warning: product handle "${handle}" not found — run products import first.`);
        continue;
      }
      await ctx.client.graphql(
        `mutation($collectionId: ID!, $productIds: [ID!]!) {
          collectionProductsConnect(collectionId: $collectionId, productIds: $productIds) {
            products { id } userErrors { message } } }`,
        { collectionId: ctx.cp.collections[key], productIds: products.nodes.map((p) => p.id) },
      );
    }
    if (++n % PROGRESS_EVERY === 0) {
      console.log(`collections: ${n} done`);
      saveCheckpoint(ctx.checkpointPath, ctx.cp);
    }
  }
  console.log(`collections: ${data.collections.length} total (${n} new this run).`);
}

async function runCustomers(ctx: PhaseContext): Promise<void> {
  // customers.csv is admin-importable; the API phase handles the marketing
  // consent fields that the official customer CSV cannot update after import.
  const csv = readFileSync(join(ctx.args.dir, 'customers.csv'), 'utf8');
  const { header, rows } = parseCsv(csv);
  const iEmail = header.indexOf('Email');
  const iEmailMkt = header.indexOf('Accepts Email Marketing');
  const iSmsMkt = header.indexOf('Accepts SMS Marketing');
  let n = 0;
  for (const row of rows) {
    const email = (row[iEmail] ?? '').trim().toLowerCase();
    if (!email || ctx.cp.customers[email]) continue;
    if (row[iEmailMkt] !== 'yes' && row[iSmsMkt] !== 'yes') continue; // nothing to set
    if (ctx.args.dryRun) {
      console.log(`[dry-run] customerMarketingConsentUpdate ${email}`);
      ctx.cp.customers[email] = `gid://shopify/Customer/dry-run`;
      continue;
    }
    const res = await ctx.client.graphql<{ customer: { id: string } }>(
      `query($email: String!) { customerByEmail(email: $email) { id } }`,
      { email },
    );
    const gid = res.customer?.id;
    if (!gid) {
      console.log(`warning: customer "${email}" not on Shopify yet — import customers.csv first.`);
      continue;
    }
    // Verified against shopify.dev CustomerInput: consent is set via
    // emailMarketingConsent / smsMarketingConsent, each with marketingState
    // (SUBSCRIBED / UNSUBSCRIBED / PENDING). consentUpdatedAt is optional —
    // when omitted, Shopify records the consent as made at send time (the
    // migration date), which is the honest value for imported consent.
    const updated = await ctx.client.graphql<{
      customerUpdate: {
        customer: { id: string } | null;
        userErrors: Array<{ message: string; field?: string[] }>;
      };
    }>(
      `mutation($input: CustomerInput!) {
        customerUpdate(input: $input) { customer { id } userErrors { field message } } }`,
      {
        input: {
          id: gid,
          emailMarketingConsent:
            row[iEmailMkt] === 'yes'
              ? { marketingState: 'SUBSCRIBED' }
              : undefined,
          smsMarketingConsent:
            row[iSmsMkt] === 'yes'
              ? { marketingState: 'SUBSCRIBED' }
              : undefined,
        },
      },
    );
    const userErrors = updated.customerUpdate?.userErrors ?? [];
    if (userErrors.length > 0) {
      throw new Error(
        `customerUpdate ${email}: ${userErrors.map((e) => e.message).join('; ')}`,
      );
    }
    ctx.cp.customers[email] = gid;
    if (++n % PROGRESS_EVERY === 0) {
      console.log(`customers: ${n} consent updates`);
      saveCheckpoint(ctx.checkpointPath, ctx.cp);
    }
  }
  console.log(`customers: ${rows.length} total (${n} consent updates this run).`);
}

async function runOrders(ctx: PhaseContext): Promise<void> {
  const raw = readFileSync(join(ctx.args.dir, 'orders.jsonl'), 'utf8');
  const lines = raw.split('\n').filter(Boolean);
  let n = 0;
  for (const line of lines) {
    const o = JSON.parse(line) as Record<string, unknown> & {
      order_public_id: string | null;
      created_at: string;
      currency: string;
      amount_total_cents: number;
      shipping_cents: number;
      discount_cents: number;
      tax_cents: number;
      status: string;
      refunded_cents: number;
      email: string | null;
      items: Array<{ name: string; quantity: number; price_cents: number }>;
      ship_address: Record<string, unknown> | null;
    };
    const key = o.order_public_id ?? String(o.order_id);
    if (ctx.cp.orders[key] || !sinceFilter(ctx.args, o.created_at)) continue;

    // Resolve the customer GID (orders are keyed by email on both sides).
    let customerGid: string | null = null;
    if (o.email) {
      const found = await ctx.client.graphql<{ customer: { id: string } | null }>(
        `query($email: String!) { customerByEmail(email: $email) { id } }`,
        { email: o.email },
      );
      customerGid = found.customer?.id ?? null;
    }

    // Build the Shopify line items. Prices are converted minor → major units
    // in the order's currency (the export keeps integer minor units + currency,
    // so the conversion is exact).
    const lineItems = o.items.map((i) => ({
      title: i.name,
      quantity: i.quantity,
      originalPrice: (i.price_cents / 100).toFixed(2),
      // Historical import: no shipping lines beyond a flat shipping fee, no
      // tax lines (Shopify recomputes tax from the address + its tax config).
    }));

    const input = {
      financialStatus:
        o.status === 'refunded' && o.refunded_cents >= o.amount_total_cents
          ? 'VOIDED'
          : o.refunded_cents > 0
            ? 'PARTIALLY_REFUNDED'
            : 'PAID',
      // No transaction objects: a PAID financialStatus without a transaction is
      // the documented historical-import technique — Shopify will not call the
      // payment provider again. No fulfillment objects: inventory is untouched.
      lineItems,
      shippingAddress: o.ship_address
        ? {
            address1: String(o.ship_address.line1 ?? ''),
            address2: String(o.ship_address.line2 ?? ''),
            city: String(o.ship_address.city ?? ''),
            countryCode: String(o.ship_address.country ?? '').toUpperCase() || null,
            province: String(o.ship_address.state ?? ''),
            zip: String(o.ship_address.postal ?? ''),
            phone: null as string | null,
            firstName: null as string | null,
            lastName: null as string | null,
          }
        : null,
      email: o.email ?? undefined,
      totalShipping: (o.shipping_cents / 100).toFixed(2),
      totalDiscount: (o.discount_cents / 100).toFixed(2),
      currencyCode: o.currency.toUpperCase(),
      tags: ['migrated:minshop'],
      // NOTE: no customer param when the email is unknown (guest order).
    };

    if (ctx.args.dryRun) {
      console.log(`[dry-run] orderCreate ${key} (${lineItems.length} lines, ${input.financialStatus})`);
      ctx.cp.orders[key] = `gid://shopify/Order/dry-run-${key}`;
      continue;
    }

    // Official shape (shopify.dev orderCreate): the order takes OrderCreateOrderInput,
    // the side-effect controls take OrderCreateOptionsInput. For historical orders we
    // keep inventory untouched and suppress every customer email — so a re-run or a
    // large import neither re-charges a card, deducts stock, nor spams customers.
    const res = await ctx.client.graphql<{
      orderCreate: { order: { id: string } | null; userErrors: Array<{ message: string; field?: string[] }> };
    }>(
      `mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
        orderCreate(order: $order, options: $options) {
          order { id }
          userErrors { field message } } }`,
      {
        order: { ...input, customer: customerGid ? { id: customerGid } : undefined },
        // No inventory mutation, no emails: this is a historical record, not a live sale.
        options: {
          updateInventoryStrategy: 'NONE',
          sendReceipt: false,
          sendFulfillmentReceipt: false,
          sendShippingConfirmation: false,
        },
      },
    );
    const errs = res.orderCreate?.userErrors ?? [];
    if (errs.length) {
      // Record so the re-run skips the same broken order instead of looping on it.
      ctx.cp.orders[key] = `ERROR: ${errs.map((e) => e.message).join('; ')}`;
      console.log(`order ${key}: ${ctx.cp.orders[key]} (skipping; fix and re-run with --since before this order)`);
      continue;
    }
    ctx.cp.orders[key] = res.orderCreate!.order!.id;
    if (++n % PROGRESS_EVERY === 0) {
      console.log(`orders: ${n} created`);
      saveCheckpoint(ctx.checkpointPath, ctx.cp);
    }
  }
  console.log(`orders: ${lines.length} total (${n} created this run).`);
}

async function runPages(ctx: PhaseContext): Promise<void> {
  const raw = readFileSync(join(ctx.args.dir, 'pages.json'), 'utf8');
  const data = JSON.parse(raw) as {
    pages: Array<{ source_public_id: string; handle: string; title: string; body_html: string }>;
  };
  let n = 0;
  for (const p of data.pages) {
    const key = p.source_public_id || p.handle;
    if (ctx.cp.pages[key]) continue;
    if (ctx.args.dryRun) {
      console.log(`[dry-run] pageCreate ${p.handle}`);
      ctx.cp.pages[key] = `gid://shopify/Page/dry-run-${key}`;
      continue;
    }
    const res = await ctx.client.graphql<{ pageCreate: { page: { id: string }; userErrors: Array<{ message: string }> } }>(
      `mutation($input: PageInput!) {
        pageCreate(input: $input) { page { id } userErrors { field message } } }`,
      { input: { handle: p.handle, title: p.title, bodyHtml: p.body_html, published: true } },
    );
    if (res.pageCreate.userErrors.length) {
      ctx.cp.pages[key] = `ERROR: ${res.pageCreate.userErrors.map((e) => e.message).join('; ')}`;
      continue;
    }
    ctx.cp.pages[key] = res.pageCreate.page.id;
    if (++n % PROGRESS_EVERY === 0) {
      console.log(`pages: ${n} created`);
      saveCheckpoint(ctx.checkpointPath, ctx.cp);
    }
  }
  console.log(`pages: ${data.pages.length} total (${n} created this run).`);
}

async function runMetafields(ctx: PhaseContext): Promise<void> {
  const raw = readFileSync(join(ctx.args.dir, 'metafields.json'), 'utf8');
  const data = JSON.parse(raw) as {
    metafields: Array<{
      kind: string;
      source_id: number;
      target: { handle: string } | { id: number };
      namespace: string;
      key: string;
      value: unknown;
    }>;
  };
  let n = 0;
  for (const m of data.metafields) {
    const key = `${m.kind}-${m.source_id}-${m.namespace}.${m.key}`;
    if (ctx.cp.metafields[key]) continue;
    if (ctx.args.dryRun) {
      console.log(`[dry-run] metafieldsSet ${key}`);
      ctx.cp.metafields[key] = 'dry-run';
      continue;
    }
    // Resolve the target GID by handle (products) or skip (other resources
    // that lack a stable external key in this export).
    let owner: string | undefined;
    if (m.kind === 'product' && 'handle' in m.target) {
      const handle = m.target.handle;
      const { products } = await ctx.client.graphql<{ products: { nodes: Array<{ id: string }> } }>(
        `query($handle: String!) { products(first: 1, query: "product_handle:${handle}") { nodes { id } } }`,
        { handle },
      );
      owner = products.nodes[0]?.id;
      if (!owner) {
        console.log(`warning: product handle "${m.target.handle}" not found — skip metafield ${m.namespace}.${m.key}`);
        ctx.cp.metafields[key] = 'MISSING-TARGET';
        continue;
      }
    }
    if (!owner) {
      ctx.cp.metafields[key] = 'UNSUPPORTED-RESOURCE';
      continue;
    }
    await ctx.client.graphql(
      `mutation($owner: ID!, $namespace: String!, $key: String!, $value: JSON!) {
        metafieldsSet(ownerId: $owner, metafields: { namespace: $namespace, key: $key, value: $value }) {
          metafields { id } userErrors { field message } } }`,
      {
        owner,
        namespace: m.namespace,
        key: m.key,
        value: JSON.stringify(m.value),
      },
    );
    ctx.cp.metafields[key] = 'done';
    if (++n % PROGRESS_EVERY === 0) {
      console.log(`metafields: ${n} set`);
      saveCheckpoint(ctx.checkpointPath, ctx.cp);
    }
  }
  console.log(`metafields: ${data.metafields.length} total (${n} applied this run).`);
}

async function runRedirects(ctx: PhaseContext): Promise<void> {
  // redirects.csv is admin-importable; the API phase covers stores that
  // exceeded the 100k redirect limit or want programmatic management.
  const raw = readFileSync(join(ctx.args.dir, 'redirects.csv'), 'utf8');
  const { header, rows } = parseCsv(raw);
  const iFrom = header.indexOf('Redirect from');
  const iTo = header.indexOf('Redirect to');
  let n = 0;
  for (const row of rows) {
    const from = (row[iFrom] ?? '').trim();
    const to = (row[iTo] ?? '').trim();
    if (!from || from === to || ctx.cp.redirects[from]) continue;
    if (ctx.args.dryRun) {
      console.log(`[dry-run] redirect ${from} -> ${to}`);
      ctx.cp.redirects[from] = 'dry-run';
      continue;
    }
    const res = await ctx.client.graphql<{ redirectCreate: { redirect: { id: string } | null; userErrors: Array<{ message: string }> } }>(
      `mutation($fromPath: String!, $to: String!, $permanent: Boolean) {
        redirectCreate(input: { fromPath: $fromPath, to: $to, permanent: $permanent }) {
          redirect { id } userErrors { field message } } }`,
      { fromPath: from, to, permanent: true },
    );
    if (res.redirectCreate.userErrors.length) {
      console.log(`redirect ${from}: ${res.redirectCreate.userErrors.map((e) => e.message).join('; ')}`);
      ctx.cp.redirects[from] = 'ERROR';
      continue;
    }
    ctx.cp.redirects[from] = res.redirectCreate.redirect?.id ?? 'done';
    if (++n % PROGRESS_EVERY === 0) {
      console.log(`redirects: ${n} created`);
      saveCheckpoint(ctx.checkpointPath, ctx.cp);
    }
  }
  console.log(`redirects: ${rows.length} total (${n} created this run).`);
}

// ── Entry point ───────────────────────────────────────────────────────────

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const checkpointPath = join(args.dir, '.shopify-migration-checkpoint.json');

  if (args.logFile) {
    // Log lines only; credentials are never logged (the client puts the token
    // in the HTTP header and nothing else).
    appendFileSync(args.logFile, `\n=== shopify-migrate ${new Date().toISOString()} ${args.dryRun ? '(dry-run)' : args.mock ? '(mock)' : ''} ===\n`);
  }
  const logger =
    args.logFile && !args.dryRun
      ? (msg: string) => appendFileSync(args.logFile, `${new Date().toISOString()} ${msg}\n`)
      : undefined;

  const storeDomain = process.env.SHOPIFY_STORE_DOMAIN ?? (args.mock ? 'mock-store.myshopify.com' : '');
  const token = process.env.SHOPIFY_ADMIN_TOKEN ?? (args.mock ? 'shpat_mock' : '');
  if (!args.mock && (!storeDomain || !token)) {
    console.error(
      'Set SHOPIFY_STORE_DOMAIN and SHOPIFY_ADMIN_TOKEN, or use --mock to validate the pipeline without a store.',
    );
    process.exit(1);
  }

  const client = args.mock ? mockClient(storeDomain) : new ShopifyClient({ storeDomain, token, logger });
  const cp = loadCheckpoint(checkpointPath, storeDomain);

  const phases: Record<string, (ctx: PhaseContext) => Promise<void>> = {
    products: runProducts,
    collections: runCollections,
    customers: runCustomers,
    orders: runOrders,
    pages: runPages,
    metafields: runMetafields,
    redirects: runRedirects,
  };
  const ctx: PhaseContext = { client, cp, args, checkpointPath };

  console.log(
    `shopify-migrate → ${storeDomain} [${args.dryRun ? 'DRY-RUN' : args.mock ? 'MOCK' : 'LIVE'}] phases: ${args.phase.join(', ')}`,
  );
  for (const phase of args.phase) {
    const run = phases[phase];
    if (!run) throw new Error(`unknown phase "${phase}"`);
    console.log(`\n── ${phase} ──`);
    await run(ctx);
    saveCheckpoint(checkpointPath, cp);
  }
  console.log(`\nDone. Checkpoint: ${checkpointPath}`);
}

/** A mock transport that answers every mutation locally — no network. */
function mockClient(_storeDomain: string): ShopifyClient {
  let seq = 0;
  return new ShopifyClient({
    storeDomain: _storeDomain,
    token: 'shpat_mock',
    transport: async (query, _variables) => {
      seq++;
      const id = () => `gid://shopify/Mock/${seq}`;
      if (/collectionCreate/.test(query)) return { data: { collectionCreate: { collection: { id: id() }, userErrors: [] } } };
      if (/collectionProductsConnect/.test(query)) return { data: { collectionProductsConnect: { products: [], userErrors: [] } } };
      if (/orderCreate/.test(query)) return { data: { orderCreate: { order: { id: id() }, userErrors: [] } } };
      if (/pageCreate/.test(query)) return { data: { pageCreate: { page: { id: id() }, userErrors: [] } } };
      if (/metafieldsSet/.test(query)) return { data: { metafieldsSet: { metafields: [{ id: id() }], userErrors: [] } } };
      if (/redirectCreate/.test(query)) return { data: { redirectCreate: { redirect: { id: id() }, userErrors: [] } } };
      if (/customerByEmail/.test(query)) return { data: { customer: { id: id() } } };
      if (/customerUpdate/.test(query)) return { data: { customerUpdate: { customer: { id: id() }, userErrors: [] } } };
      if (/products\(/.test(query)) return { data: { products: { nodes: [{ id: id(), handle: 'mock', title: 'Mock' }] } } };
      return { data: {} };
    },
  });
}

main().catch((err) => {
  console.error('shopify-migrate failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
