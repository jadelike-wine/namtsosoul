/**
 * The migration phases, as plain functions on data.
 *
 * Each one takes its rows, the checkpoint map it owns, and a `graphql` call —
 * no files, no process, no network — so what a phase SENDS and what it
 * RECORDS on every outcome is unit-testable: this is where "a failed write is
 * retried by the next run" and "a dry run records nothing" are proven.
 *
 * Rules every phase here follows:
 *   - a checkpoint entry is skipped only when `isSettled` says it landed;
 *   - a failure is recorded as `ERROR: <message>` and the phase moves on, so
 *     the next run retries it and the summary counts it;
 *   - a dry run calls nothing and records nothing;
 *   - the checkpoint is saved after EVERY landed write. A request can throw (a
 *     dropped connection, a GraphQL error, an exhausted retry) and end the run;
 *     saving only every Nth write would leave the last N-1 landed writes off
 *     disk, and the re-run would send them again — for a create, twice;
 *   - every `userErrors` list is read. A mutation that returns userErrors has
 *     not done its work, whatever its payload looks like;
 *   - `skipped` means "already done, or nothing to do". Anything that was NOT
 *     migrated is `failed` or `pending`, because the run's exit status rests on
 *     that difference.
 */

import {
  CUSTOMER_BY_EMAIL_QUERY,
  CUSTOMER_EMAIL_CONSENT_MUTATION,
  CUSTOMER_SMS_CONSENT_MUTATION,
  PAGE_CREATE_MUTATION,
  PRODUCT_BY_IDENTIFIER_QUERY,
  PRODUCTS_LIST_QUERY,
  URL_REDIRECT_CREATE_MUTATION,
} from './operations.ts';
import { isSettled } from './checkpoint.ts';
import { API_VERSION } from './client.ts';

export interface PhaseResult {
  total: number;
  /** Written (or, for a dry run, listed) this run. */
  applied: number;
  /** Recorded as `ERROR: <message>`; the next run retries these. */
  failed: number;
  /**
   * Not sent, so NOT migrated: a prerequisite is missing (a product not
   * imported yet, a customer not on the store) or the item sits on a resource
   * this CLI cannot address. Kept apart from `skipped` so that "nothing left
   * to do" and "could not do it" never share a count.
   */
  pending: number;
  /** Already settled, or nothing to do. */
  skipped: number;
}

export type PhaseOutcome = PhaseResult | { unavailable: string };

export interface PhaseDeps<Row> {
  rows: Row[];
  /** The checkpoint map this phase owns, mutated in place. */
  checkpoint: Record<string, string>;
  dryRun: boolean;
  /** The GraphQL client's call — injected so the phase runs without a network. */
  graphql: (query: string, variables: Record<string, unknown>) => Promise<unknown>;
  /** Persist progress. A no-op during a dry run. */
  save?: () => void;
  log?: (message: string) => void;
}

const PROGRESS_EVERY = 20;

const start = (total: number): PhaseResult => ({ total, applied: 0, failed: 0, pending: 0, skipped: 0 });

/** The `userErrors` messages of one mutation payload, or [] when it succeeded. */
export function userErrorsOf(res: unknown, mutation: string): string[] {
  const payload = (res as Record<string, unknown> | null)?.[mutation] as
    | { userErrors?: Array<{ message: string }> }
    | undefined
    | null;
  return (payload?.userErrors ?? []).map((e) => e.message);
}

/** The GID a successful create payload carries, under `mutation > field > id`. */
export function createdId(res: unknown, mutation: string, field: string): string {
  const payload = (res as Record<string, unknown>)[mutation] as Record<string, unknown>;
  return (payload[field] as { id: string }).id;
}

// ── products ───────────────────────────────────────────────────────────────

/** `products(first:)` returns at most this many per page; a shorter page is the whole list. */
const PRODUCTS_PAGE = 250;

export interface ProductCheckRow {
  title: string;
  /** The row's URL handle, or null when the package has no handle column. */
  handle: string | null;
}

/**
 * products.csv is imported through Shopify's admin; this phase only checks the
 * result. It writes nothing, so in a dry run it sends nothing either.
 *
 * When the rows carry handles (they do for every export this repo produces),
 * each product is resolved BY HANDLE. A count proves nothing — a store with the
 * right number of products can still be missing the ones that matter, and the
 * followups doc records exactly that gap. With no handle column at all the old
 * count comparison is the only available check, and it says so in the log.
 */
export async function runProductsPhase(deps: {
  expected: number;
  /** Rows to verify individually; when absent/empty, the count fallback is used. */
  rows?: ProductCheckRow[];
  dryRun: boolean;
  graphql: PhaseDeps<never>['graphql'];
  log?: (message: string) => void;
}): Promise<PhaseResult> {
  const log = deps.log ?? (() => undefined);
  const result = start(deps.expected);
  if (deps.dryRun) {
    log(`products: ${deps.expected} product row(s) in products.csv (dry-run: not checked against Shopify).`);
    return result;
  }

  const rows = deps.rows ?? [];
  if (rows.length > 0 && rows.every((row) => row.handle)) {
    const missing: string[] = [];
    for (const row of rows) {
      const found = (await deps.graphql(PRODUCT_BY_IDENTIFIER_QUERY, {
        identifier: { handle: row.handle },
      })) as { productByIdentifier?: { id: string } | null };
      if (found.productByIdentifier?.id) result.skipped++;
      else {
        result.pending++;
        missing.push(`${row.title} (${row.handle})`);
      }
    }
    log(
      `products: ${deps.expected} product row(s) expected from products.csv; ${result.skipped} found on Shopify` +
        (missing.length > 0
          ? `, ${missing.length} not imported yet: ${missing.join(', ')}. Import products.csv and re-run; collections and metafields need them.`
          : '.'),
    );
    return result;
  }

  const { products } = (await deps.graphql(PRODUCTS_LIST_QUERY, { first: PRODUCTS_PAGE })) as {
    products: { nodes: unknown[] };
  };
  const onShopify = products.nodes.length;
  if (onShopify >= PRODUCTS_PAGE) {
    // A full page says only "at least this many"; the count cannot be checked from it.
    result.skipped = deps.expected;
    log(
      `products: ${deps.expected} product row(s) expected from products.csv; Shopify holds ${PRODUCTS_PAGE} or more, ` +
        'so the count was not checked — verify it in the admin (the package has no URL handle column to check rows).',
    );
    return result;
  }
  result.skipped = Math.min(onShopify, deps.expected);
  result.pending = Math.max(0, deps.expected - onShopify);
  log(
    `products: ${deps.expected} product row(s) expected from products.csv; Shopify holds ${onShopify}.` +
      (result.pending > 0
        ? ` ${result.pending} not imported yet — import products.csv and re-run; collections and metafields need them.`
        : ''),
  );
  return result;
}

// ── customers ──────────────────────────────────────────────────────────────

export interface CustomerConsentRow {
  email: string;
  emailMarketing: boolean;
  smsMarketing: boolean;
  /** Original consent instant from the export, when it has one. */
  emailOptedAt?: string | null;
  smsOptedAt?: string | null;
}

/**
 * Shopify accepts `consentUpdatedAt` as an ISO-8601 instant. The export only
 * carries a timestamp when the store actually recorded one; a malformed value
 * is dropped (and said out loud) rather than sent as a guess.
 */
export function consentTimestamp(value: string | null | undefined, log: (message: string) => void): string | undefined {
  if (!value) return undefined;
  const time = Date.parse(value);
  if (Number.isNaN(time)) {
    log(`warning: ignoring unreadable consent timestamp "${value}" — Shopify will record the migration date instead`);
    return undefined;
  }
  return new Date(time).toISOString();
}

/**
 * customers.csv is admin-importable; this phase records the marketing consent
 * the import does not set, through the two mutations made for it
 * (`customerUpdate` sends people to them for exactly this). Only customers
 * that asked for something are touched. A customer not on Shopify yet is NOT
 * recorded, and counts as pending: that consent is not on the store.
 */
export async function runCustomersPhase(deps: PhaseDeps<CustomerConsentRow>): Promise<PhaseResult> {
  const log = deps.log ?? (() => undefined);
  const result = start(deps.rows.length);
  for (const row of deps.rows) {
    if (!row.email || isSettled(deps.checkpoint[row.email])) {
      result.skipped++;
      continue;
    }
    if (!row.emailMarketing && !row.smsMarketing) {
      result.skipped++; // nothing to set
      continue;
    }
    if (deps.dryRun) {
      log(`[dry-run] marketing consent ${row.email} (email${row.smsMarketing ? ' + SMS' : ''})`);
      result.applied++;
      continue;
    }
    const found = (await deps.graphql(CUSTOMER_BY_EMAIL_QUERY, {
      identifier: { emailAddress: row.email },
    })) as { customerByIdentifier?: { id: string } | null };
    const gid = found.customerByIdentifier?.id;
    if (!gid) {
      log(`warning: customer "${row.email}" not on Shopify yet — import customers.csv first.`);
      result.pending++;
      continue;
    }
    // consentUpdatedAt travels only when the export carries the real instant
    // (customers-consent.json, written from the store's opted_at columns).
    // Without it Shopify records the migration date, which is visibly different
    // from the truth; the fallback says so in the package README.
    const updates: Array<[document: string, mutation: string, input: Record<string, unknown>]> = [];
    if (row.emailMarketing) {
      const consentUpdatedAt = consentTimestamp(row.emailOptedAt, log);
      updates.push([
        CUSTOMER_EMAIL_CONSENT_MUTATION,
        'customerEmailMarketingConsentUpdate',
        {
          customerId: gid,
          emailMarketingConsent: {
            marketingState: 'SUBSCRIBED',
            ...(consentUpdatedAt ? { consentUpdatedAt } : {}),
          },
        },
      ]);
    }
    if (row.smsMarketing) {
      const consentUpdatedAt = consentTimestamp(row.smsOptedAt, log);
      updates.push([
        CUSTOMER_SMS_CONSENT_MUTATION,
        'customerSmsMarketingConsentUpdate',
        {
          customerId: gid,
          smsMarketingConsent: {
            marketingState: 'SUBSCRIBED',
            ...(consentUpdatedAt ? { consentUpdatedAt } : {}),
          },
        },
      ]);
    }
    const errors: string[] = [];
    for (const [document, mutation, input] of updates) {
      errors.push(...userErrorsOf(await deps.graphql(document, { input }), mutation));
      // Stop at the first refusal: nothing is settled until all of it is.
      if (errors.length > 0) break;
    }
    if (errors.length > 0) {
      deps.checkpoint[row.email] = `ERROR: ${errors.join('; ')}`;
      result.failed++;
      deps.save?.();
      log(`customer ${row.email}: ${errors.join('; ')} (recorded; the next run retries)`);
      continue;
    }
    deps.checkpoint[row.email] = gid;
    result.applied++;
    deps.save?.();
    if (result.applied % PROGRESS_EVERY === 0) log(`customers: ${result.applied} consent updates`);
  }
  return result;
}

// ── orders ─────────────────────────────────────────────────────────────────

/**
 * Why the orders phase cannot run, said plainly to the operator. The payload
 * this CLI used to build was written against a much older schema; against the
 * pinned version its fields do not exist (checked 2026-12-13 against the
 * Admin GraphQL reference for OrderCreateOrderInput, OrderCreateLineItemInput
 * and OrderCreateOptionsInput).
 */
export const ORDERS_PHASE_UNAVAILABLE = [
  `Historical orders are still NOT created against Admin API ${API_VERSION}.`,
  '  OrderCreateOrderInput has no totalShipping / totalDiscount / currencyCode — it has currency,',
  '  shippingLines and taxLines, and a line item price is priceSet, so the old payload would be rejected.',
  '  A replacement could be built — orderCreate exists in this version — but it is a FINANCIAL write:',
  '  amounts, taxes, shipping lines, discounts and the paid/unpaid state must all be reproduced exactly,',
  '  it needs an offline token, and it may record inventory or notification side effects. None of that',
  '  has been checked on a development store, so this CLI refuses instead of guessing.',
  'orders.jsonl in the export package is complete and unaffected; no order was created.',
  'The file now also carries the order-level note and each line item note, so a rebuild does not lose them.',
].join('\n');

/**
 * Takes no client on purpose, so it cannot send anything. The orders phase is
 * reported as unavailable rather than skipped silently: a run that asked for
 * it exits non-zero.
 */
export async function runOrdersPhase(): Promise<PhaseOutcome> {
  return { unavailable: ORDERS_PHASE_UNAVAILABLE };
}

// ── pages ──────────────────────────────────────────────────────────────────

export interface PageRow {
  /** Checkpoint key: the source public ID, or the handle for an older export. */
  key: string;
  handle: string;
  title: string;
  /** Rendered HTML from the export (the same renderMarkdown the store served). */
  bodyHtml: string;
}

export async function runPagesPhase(deps: PhaseDeps<PageRow>): Promise<PhaseResult> {
  const log = deps.log ?? (() => undefined);
  const result = start(deps.rows.length);
  for (const page of deps.rows) {
    if (isSettled(deps.checkpoint[page.key])) {
      result.skipped++;
      continue;
    }
    if (deps.dryRun) {
      log(`[dry-run] pageCreate ${page.handle}`);
      result.applied++;
      continue;
    }
    const res = await deps.graphql(PAGE_CREATE_MUTATION, {
      page: { title: page.title, handle: page.handle, body: page.bodyHtml, isPublished: true },
    });
    const errors = userErrorsOf(res, 'pageCreate');
    if (errors.length > 0) {
      deps.checkpoint[page.key] = `ERROR: ${errors.join('; ')}`;
      result.failed++;
      deps.save?.();
      log(`page ${page.handle}: ${errors.join('; ')} (recorded; the next run retries)`);
      continue;
    }
    deps.checkpoint[page.key] = createdId(res, 'pageCreate', 'page');
    result.applied++;
    deps.save?.();
    if (result.applied % PROGRESS_EVERY === 0) log(`pages: ${result.applied} created`);
  }
  return result;
}

// ── redirects ──────────────────────────────────────────────────────────────

export interface RedirectRow {
  from: string;
  to: string;
}

export async function runRedirectsPhase(deps: PhaseDeps<RedirectRow>): Promise<PhaseResult> {
  const log = deps.log ?? (() => undefined);
  const result = start(deps.rows.length);
  for (const row of deps.rows) {
    // A path with no target, or one that points at itself, is not a redirect.
    if (!row.from || row.from === row.to || isSettled(deps.checkpoint[row.from])) {
      if (row.from && row.from === row.to) log(`warning: redirect ${row.from} points at itself — not sent`);
      result.skipped++;
      continue;
    }
    if (deps.dryRun) {
      log(`[dry-run] urlRedirectCreate ${row.from} -> ${row.to}`);
      result.applied++;
      continue;
    }
    const res = await deps.graphql(URL_REDIRECT_CREATE_MUTATION, {
      urlRedirect: { path: row.from, target: row.to },
    });
    const errors = userErrorsOf(res, 'urlRedirectCreate');
    if (errors.length > 0) {
      deps.checkpoint[row.from] = `ERROR: ${errors.join('; ')}`;
      result.failed++;
      deps.save?.();
      log(`redirect ${row.from}: ${errors.join('; ')} (recorded; the next run retries)`);
      continue;
    }
    deps.checkpoint[row.from] = createdId(res, 'urlRedirectCreate', 'urlRedirect');
    result.applied++;
    deps.save?.();
    if (result.applied % PROGRESS_EVERY === 0) log(`redirects: ${result.applied} created`);
  }
  return result;
}
