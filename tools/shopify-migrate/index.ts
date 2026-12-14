#!/usr/bin/env node
/**
 * shopify-migrate — the Shopify API migration tool.
 *
 * Run AFTER you have a Shopify store and admin access token. It moves the data
 * that the official CSVs cannot: collections, customer marketing consent,
 * pages, metafields, and redirects — through the Admin GraphQL API. (Historical
 * orders are NOT migrated yet; see the orders phase.)
 *
 * Standalone by design: it reads the exported JSON/CSV files (unzip the
 * migration package) and talks to Shopify directly. It never imports the
 * app (whose modules load cloudflare:workers bindings) and never needs the
 * store running.
 *
 *   node --experimental-strip-types tools/shopify-migrate/index.ts \
 *     --dir /path/to/unzipped/export --dry-run
 *
 * This file is only the entry point: arguments, reading the package, and the
 * run loop. Every request the CLI sends lives in operations.ts, every phase in
 * phases.ts / collections.ts / metafields.ts, and the checkpoint rules in
 * checkpoint.ts — all importable and tested without running this file.
 *
 * Credentials come from the ENVIRONMENT ONLY (never from source, logs, or the
 * export files):
 *   SHOPIFY_STORE_DOMAIN   your-store.myshopify.com
 *   SHOPIFY_ADMIN_TOKEN    shpat_… (Admin API custom app token)
 *
 * Safety properties (see docs/shopify-migration.md → "Running the CLI"):
 *   - version-pinned: every request was checked against ONE Admin API version
 *     (client.ts → API_VERSION). A store serving any other version stops the
 *     run before the first write.
 *   - idempotent: a run records source→Shopify GID mappings in a checkpoint
 *     file; re-running skips anything that actually landed. A checkpoint written
 *     by an older CLI is refused, not trusted: that version could record a
 *     failed write as done.
 *   - retried: a write that failed is recorded as `ERROR: …` and is retried by
 *     the next run — never skipped as if it had succeeded.
 *   - visible: a collection is created WITH its products and then published to
 *     the Online Store (collections are unpublished by default), and it counts
 *     as done only when it reads back as published.
 *   - dry-run: `--dry-run` prints every request it would send, sends nothing,
 *     and records no progress, so the real run after it migrates everything.
 *   - rate-limited: honours Shopify's 50-points/sec bucket and 429 Retry-After.
 *   - honest about orders: the orders phase cannot run against the pinned API
 *     version. It creates nothing and makes the run exit non-zero.
 *   - honest about completion: the exit status is 0 only when every requested
 *     phase ended with nothing failed and nothing pending. A script that reads
 *     only the exit status cannot mistake a partial migration for a whole one.
 */

import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
// Imported explicitly (not as a global) so Node's `process` stays scoped to
// this CLI — see node-shims.d.ts.
import process from 'node:process';
import { parseCsv } from '../../src/features/shopify/csv.ts';
import { API_VERSION, ShopifyClient } from './client.ts';
import { MOCK_STORE_DOMAIN, openRunStore, type Checkpoint } from './checkpoint.ts';
import { createMockClient } from './mock.ts';
import {
  runCustomersPhase,
  runOrdersPhase,
  runPagesPhase,
  runProductsPhase,
  runRedirectsPhase,
  type PhaseOutcome,
  type PhaseResult,
} from './phases.ts';
import { runCollectionsPhase, type ExportCollection } from './collections.ts';
import { runMetafieldsPhase, type ExportMetafield } from './metafields.ts';

// ── CLI arguments ─────────────────────────────────────────────────────────

interface CliArgs {
  dir: string;
  dryRun: boolean;
  mock: boolean;
  phase: string[];
  since: string | null;
  logFile: string;
  batch: number;
  /** Whether --batch was given. Accepted but unused; said out loud. */
  batchGiven: boolean;
  /** The publication (sales channel) to publish collections to; null = find the Online Store. */
  publication: string | null;
}

const ALL_PHASES = ['products', 'collections', 'customers', 'orders', 'pages', 'metafields', 'redirects'];
/**
 * What a run does when `--phase` is not given.
 *
 * `orders` is deliberately absent: that phase cannot run (phases.ts), so
 * including it meant every default run exited non-zero by definition. Asking
 * for it explicitly still reports it as unavailable and exits non-zero.
 */
const DEFAULT_PHASES = ALL_PHASES.filter((phase) => phase !== 'orders');

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    dir: '.',
    dryRun: false,
    mock: false,
    phase: DEFAULT_PHASES,
    since: null,
    logFile: '',
    batch: 50,
    batchGiven: false,
    publication: null,
  };
  let i = 0;
  /** The value after a flag — a clear error instead of the string "undefined". */
  const value = (flag: string): string => {
    const next = argv[++i];
    if (next === undefined || next.startsWith('--')) throw new Error(`${flag} needs a value`);
    return next;
  };
  for (i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir') args.dir = value('--dir');
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--mock') args.mock = true;
    else if (a === '--phase') args.phase = value('--phase').split(',').map((p) => p.trim()).filter(Boolean);
    else if (a === '--since') args.since = value('--since');
    else if (a === '--log') args.logFile = value('--log');
    else if (a === '--batch') {
      args.batch = Number(value('--batch')) || 50;
      args.batchGiven = true;
    } else if (a === '--publication') args.publication = value('--publication');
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
                     Default: all of them EXCEPT orders (see below).
  --dry-run          log every request it would send; sends nothing and records nothing
  --mock             run against built-in mock responses (no store needed)
  --log <path>       append a machine-readable JSONL log (one JSON object per line)
  --since <iso>      accepted, but currently has no effect: it only filtered the
                     orders phase, which cannot run (a notice is printed)
  --batch <n>        accepted, but currently unused (a notice is printed)
  --publication <gid> the publication (sales channel) collections are published to.
                     Normally found automatically; pass it when the store has
                     several publications and the Online Store is not unambiguous.

Environment (required unless --mock):
  SHOPIFY_STORE_DOMAIN   e.g. your-store.myshopify.com
  SHOPIFY_ADMIN_TOKEN    shpat_… custom app token. Scopes the phases need beyond
                         products/customers: write_customers (marketing consent),
                         read_publications and write_publications (publishing
                         collections to the Online Store).

The source→Shopify ID mapping persists to <dir>/.shopify-migration-checkpoint.json
so a run is resumable and re-running never creates duplicates. A write that fails
is recorded there as ERROR and retried by the next run. A checkpoint written by
an older version of this CLI is refused: that version could record a failed
write as done.

Every request is checked against Admin API version ${API_VERSION} (client.ts). If
Shopify serves a different version the run stops before writing anything.

The orders phase cannot run against this API version: it creates nothing and
makes the run exit non-zero. orders.jsonl in the package is unaffected.
It is not part of the default phase list; ask for it explicitly with
--phase orders to see why it is unavailable.

Exit status: 0 only when every requested phase ended with nothing failed and
nothing pending. Anything else — a write Shopify refused, a product or customer
not imported yet, a phase that cannot run — exits 1 and says why.
`);
}

// ── Entry point ───────────────────────────────────────────────────────────

interface PhaseContext {
  client: ShopifyClient;
  cp: Checkpoint;
  args: CliArgs;
  /** Persist progress. A no-op during --dry-run. */
  save: () => void;
}

type Graphql = (query: string, variables: Record<string, unknown>) => Promise<unknown>;

function printResult(name: string, result: PhaseResult, dryRun: boolean): void {
  if (dryRun) {
    console.log(
      `${name}: ${result.total} total (${result.applied} would be sent, ` +
        (result.pending > 0 ? `${result.pending} cannot be sent, ` : '') +
        `${result.skipped} already done or nothing to do). ` +
        'DRY RUN: nothing was sent and nothing was recorded.',
    );
    return;
  }
  const incomplete = result.failed > 0 || result.pending > 0;
  console.log(
    `${name}: ${result.total} total (${result.applied} applied, ${result.failed} failed, ` +
      `${result.pending} pending, ${result.skipped} skipped).` +
      (incomplete ? ' NOT complete — this phase makes the run exit non-zero.' : ''),
  );
}

/** Read one package file as JSON — named so a missing file is easy to place. */
function readJson<T>(file: string): T {
  if (!existsSync(file)) {
    throw new Error(`missing file ${file} — unzip the migration package first, or pass --dir <unzipped package>`);
  }
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

/**
 * A column's position in a package file — or an error. Reading a missing
 * column as "" would instead skip every row of the phase as "nothing to do",
 * and the summary would read like a store with nothing to migrate.
 */
function columnIndex(header: string[], name: string, file: string): number {
  const index = header.indexOf(name);
  if (index === -1) {
    throw new Error(`${file} has no "${name}" column — not a minshop export package, or a corrupted unzip`);
  }
  return index;
}

function buildPhases(ctx: PhaseContext): Record<string, () => Promise<PhaseOutcome | void>> {
  const graphql: Graphql = (query, variables) => ctx.client.graphql<unknown>(query, variables);
  const deps = { dryRun: ctx.args.dryRun, graphql, save: ctx.save, log: console.log };
  const dir = ctx.args.dir;

  return {
    async products() {
      // products.csv is imported through Shopify's admin; this phase only
      // checks the result.
      const { header, rows } = parseCsv(readFileSync(join(dir, 'products.csv'), 'utf8'));
      const iTitle = columnIndex(header, 'Title', 'products.csv');
      const expected = rows.filter((r) => (r[iTitle] ?? '') !== '').length;
      // Every export this repo produces has a URL handle column; the phase
      // verifies those rows one by one. A package without it can only be
      // count-checked, and the phase says so rather than pretending otherwise.
      const iHandle = header.indexOf('URL handle') >= 0 ? header.indexOf('URL handle') : header.indexOf('Handle');
      const checks =
        iHandle >= 0
          ? rows
              .filter((row) => (row[iTitle] ?? '') !== '')
              .map((row) => ({ title: row[iTitle] ?? '', handle: (row[iHandle] ?? '').trim() || null }))
          : [];
      return runProductsPhase({
        expected,
        rows: checks,
        dryRun: ctx.args.dryRun,
        graphql,
        log: console.log,
      });
    },
    async collections() {
      const { collections } = readJson<{ collections: ExportCollection[] }>(join(dir, 'collections.json'));
      return runCollectionsPhase({
        ...deps,
        rows: collections,
        checkpoint: ctx.cp.collections,
        publication: ctx.args.publication,
      });
    },
    async customers() {
      // customers.csv is admin-importable; the phase sets the consent fields
      // the official CSV cannot update afterwards.
      const { header, rows } = parseCsv(readFileSync(join(dir, 'customers.csv'), 'utf8'));
      const iEmail = columnIndex(header, 'Email', 'customers.csv');
      const iEmailMkt = columnIndex(header, 'Accepts Email Marketing', 'customers.csv');
      const iSmsMkt = columnIndex(header, 'Accepts SMS Marketing', 'customers.csv');
      // The original consent instants live beside the official CSV; when the
      // file is absent (an older package) the flags still migrate, just without
      // a timestamp — which the phase says out loud.
      const consentPath = join(dir, 'customers-consent.json');
      const consent = existsSync(consentPath)
        ? new Map(
            (
              readJson<{
                customers: Array<{
                  email: string;
                  emailMarketing?: boolean;
                  emailOptedAt?: string | null;
                  smsMarketing?: boolean;
                  smsOptedAt?: string | null;
                }>;
              }>(consentPath).customers ?? []
            ).map((c) => [c.email.trim().toLowerCase(), c]),
          )
        : null;
      if (!consent) {
        console.log(
          'notice: customers-consent.json is missing — consent is migrated without the original instant ' +
            '(Shopify will record the migration date).',
        );
      }
      return runCustomersPhase({
        ...deps,
        rows: rows.map((row) => {
          const email = (row[iEmail] ?? '').trim().toLowerCase();
          const extra = consent?.get(email);
          return {
            email,
            emailMarketing: extra?.emailMarketing ?? row[iEmailMkt] === 'yes',
            smsMarketing: extra?.smsMarketing ?? row[iSmsMkt] === 'yes',
            emailOptedAt: extra?.emailOptedAt ?? null,
            smsOptedAt: extra?.smsOptedAt ?? null,
          };
        }),
        checkpoint: ctx.cp.customers,
      });
    },
    // Takes no client: the orders phase cannot send anything.
    orders: () => runOrdersPhase(),
    async pages() {
      const { pages } = readJson<{
        pages: Array<{ source_public_id: string; handle: string; title: string; body_html: string }>;
      }>(join(dir, 'pages.json'));
      return runPagesPhase({
        ...deps,
        rows: pages.map((p) => ({ key: p.source_public_id || p.handle, handle: p.handle, title: p.title, bodyHtml: p.body_html })),
        checkpoint: ctx.cp.pages,
      });
    },
    async metafields() {
      const { metafields } = readJson<{ metafields: ExportMetafield[] }>(join(dir, 'metafields.json'));
      return runMetafieldsPhase({ ...deps, rows: metafields, checkpoint: ctx.cp.metafields });
    },
    async redirects() {
      // redirects.csv is admin-importable; the API phase covers stores that
      // exceeded the 100k redirect limit or want programmatic management.
      const { header, rows } = parseCsv(readFileSync(join(dir, 'redirects.csv'), 'utf8'));
      const iFrom = columnIndex(header, 'Redirect from', 'redirects.csv');
      const iTo = columnIndex(header, 'Redirect to', 'redirects.csv');
      return runRedirectsPhase({
        ...deps,
        rows: rows.map((row) => ({ from: (row[iFrom] ?? '').trim(), to: (row[iTo] ?? '').trim() })),
        checkpoint: ctx.cp.redirects,
      });
    },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const checkpointPath = join(args.dir, '.shopify-migration-checkpoint.json');

  // JSONL, one event per line, so the log is actually machine-readable. It is
  // written in a dry run too (a dry run may not touch the checkpoint, but the
  // operator asked for a log of what it would do). Credentials are never
  // logged: the client puts the token in the HTTP header and nothing else.
  const logger = args.logFile
    ? (msg: string) => appendFileSync(args.logFile, `${JSON.stringify({ ts: new Date().toISOString(), message: msg })}\n`)
    : undefined;
  const log = (msg: string) => {
    console.log(msg);
    logger?.(msg);
  };

  // --mock must never read the real domain: a mock checkpoint keyed to it would
  // hold gid://shopify/Mock/… entries, which isSettled accepts, and the next
  // live run would report a complete migration that never happened.
  const storeDomain = args.mock ? MOCK_STORE_DOMAIN : (process.env.SHOPIFY_STORE_DOMAIN ?? '');
  const token = process.env.SHOPIFY_ADMIN_TOKEN ?? (args.mock ? 'shpat_mock' : '');
  if (!args.mock && (!storeDomain || !token)) {
    console.error(
      'Set SHOPIFY_STORE_DOMAIN and SHOPIFY_ADMIN_TOKEN, or use --mock to validate the pipeline without a store.',
    );
    process.exit(1);
  }

  const client = args.mock ? createMockClient(storeDomain) : new ShopifyClient({ storeDomain, token, logger });
  const store = openRunStore(checkpointPath, storeDomain, args.dryRun);
  const ctx: PhaseContext = { client, cp: store.cp, args, save: store.save };

  // Validate the requested phases BEFORE the version probe or any write: a
  // typo must not let the phases listed before it already run.
  const seen = new Set<string>();
  for (const phase of args.phase) {
    if (!ALL_PHASES.includes(phase)) throw new Error(`unknown phase "${phase}" — choose from ${ALL_PHASES.join(', ')}`);
    if (seen.has(phase)) throw new Error(`phase "${phase}" was listed twice`);
    seen.add(phase);
  }

  if (args.since) {
    // Said out loud rather than silently ignored: an operator who passes it
    // expects a filtered run.
    console.log('notice: --since has no effect — it only filtered the orders phase, which cannot run.');
  }
  if (args.batchGiven) console.log('notice: --batch has no effect — no phase batches requests.');

  const mode = args.dryRun ? 'DRY-RUN' : args.mock ? 'MOCK' : 'LIVE';
  console.log(
    `shopify-migrate → ${storeDomain} [${mode}] Admin API ${API_VERSION} phases: ${args.phase.join(', ')}`,
  );
  logger?.(`shopify-migrate start store=${storeDomain} mode=${mode} api=${API_VERSION} phases=${args.phase.join(',')}`);
  if (args.dryRun) {
    // A dry run sends nothing, so it cannot check what the store serves.
    console.log('dry-run: no request will be sent and the checkpoint file will not be written.');
  } else {
    // Before any phase, so a run that starts with a mutation cannot execute
    // that mutation against a version these requests were never checked on.
    await client.verifyApiVersion();
    console.log(`Shopify serves Admin API ${API_VERSION} as expected.`);
  }

  const phases = buildPhases(ctx);
  const unavailable: string[] = [];
  const incomplete: string[] = [];
  for (const phase of args.phase) {
    const run = phases[phase];
    log(`\n── ${phase} ──`);
    const outcome = await run();
    if (outcome && 'unavailable' in outcome) {
      log(outcome.unavailable);
      unavailable.push(phase);
    } else if (outcome) {
      printResult(phase, outcome, args.dryRun);
      if (!args.dryRun && (outcome.failed > 0 || outcome.pending > 0)) incomplete.push(phase);
    }
    store.save();
  }

  let exitCode = 0;
  if (incomplete.length > 0) {
    // Not a success. A script that reads only the exit status must not take a
    // run where some fields failed for a finished migration.
    console.log(`\n${incomplete.length} phase(s) are NOT complete: ${incomplete.join(', ')}.`);
    console.log('  failed  — Shopify refused the write; the reason is in the checkpoint as ERROR: …');
    console.log('  pending — not sent: a product or customer is not on the store yet, or the item is on a resource this CLI cannot address');
    console.log('  Fix the cause and re-run: only those items are sent again — the migration is NOT complete.');
    exitCode = 1;
  }
  if (unavailable.length > 0) {
    // Not a success: a caller that asked for these phases must not read the
    // run as complete.
    console.log(`\n${unavailable.length} phase(s) could not run: ${unavailable.join(', ')}.`);
    console.log('Everything else above was applied and is checkpointed; the migration is NOT complete.');
    exitCode = 1;
  }
  if (exitCode !== 0) process.exit(exitCode);
  console.log(
    `\nDone. Nothing failed and nothing is pending. Checkpoint: ${checkpointPath}` +
      (args.dryRun ? ' (unchanged — a dry run records no progress)' : ''),
  );
}

main().catch((err) => {
  console.error('shopify-migrate failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
