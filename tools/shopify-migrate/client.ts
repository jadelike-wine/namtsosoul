/**
 * The rate-limited, retrying Admin GraphQL client.
 *
 * Split out of index.ts so the version policy and the retry behaviour are
 * testable without running the CLI. It is the ONLY place that talks to the
 * network.
 */

import { PRODUCTS_LIST_QUERY } from './operations.ts';

/**
 * The ONE Admin API version the documents in operations.ts were verified
 * against (shopify.dev → Admin GraphQL reference, read on 2026-12-13).
 *
 * It is a constant on purpose, not an environment setting. Every document and
 * input object in this CLI was checked against this version's reference; an
 * override would let the same documents run against a schema nobody checked.
 * To move versions: change this, re-verify every document in operations.ts
 * against the new reference, then update the tests.
 *
 * Each version is supported for a minimum of 12 months after its release, so
 * this one needs that review before October 2027.
 */
export const API_VERSION = '2026-10';

/** Shopify reports the version it actually served on every response. */
export const SERVED_VERSION_HEADER = 'x-shopify-api-version';

/**
 * Said by every error that ends a run without the checkpoint being in doubt.
 * True because each phase saves the checkpoint after every landed write.
 */
export const RESUME_HINT = 're-run to resume; the checkpoint preserves progress';

export interface GraphqlResult {
  data: unknown;
  errors?: Array<{ message: string; locations?: unknown; extensions?: { code?: string } }>;
  /** The Admin API cost extension. `throttleStatus`, not `throttledStatus`, and
   *  there is no `resetAt` (checked 2026-12-14 against the rate-limit docs). */
  extensions?: {
    cost?: { throttleStatus?: { maximumAvailable: number; currentlyAvailable: number; restoreRate: number } };
  };
  /** The version Shopify says it served this response with; null if the header was absent. */
  apiVersion?: string | null;
}

/**
 * A retired version is not an error. Shopify "falls forward" — it answers with
 * the oldest version still supported and says so only through a response
 * header. The CLI's requests are verified against API_VERSION alone, so a
 * mismatch stops the run instead of mutating a store through a schema that was
 * never checked.
 */
export function assertServedVersion(served: string | null | undefined): void {
  if (served === API_VERSION) return;
  if (!served) {
    throw new Error(
      `Could not confirm which Admin API version Shopify served (no ${SERVED_VERSION_HEADER} header). ` +
        `The migration's requests are verified against ${API_VERSION} only, so it stops here rather than guess.`,
    );
  }
  throw new Error(
    `Shopify served Admin API version ${served}, not the pinned ${API_VERSION}. ` +
      'The pinned version has most likely been retired and the request fallen forward. ' +
      `Update API_VERSION in tools/shopify-migrate/client.ts and re-verify every document in ` +
      'operations.ts against that version before re-running. Nothing further was sent.',
  );
}

/**
 * Shopify Admin API cost model (standard plan, checked 2026-12-14): the bucket
 * restores 100 points/second and holds 2,000 points. A mutation costs 10; a
 * connection costs `first` (so a 250-product page is ~250 points). This token
 * bucket is therefore deliberately conservative, and it is only a pace-setter —
 * the authoritative signal is Shopify's own `THROTTLED` error, handled in
 * `graphql()`.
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
  /** The HTTP function; injected in tests so the real transport's header
   *  handling can be exercised without a network. */
  fetchImpl?: typeof fetch;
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
    const doFetch = opts.fetchImpl ?? fetch;
    this.transport =
      opts.transport ??
      (async (query, variables) => {
        let res: Response;
        try {
          res = await doFetch(`https://${this.storeDomain}/admin/api/${API_VERSION}/graphql.json`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              // The token goes ONLY in the header, never into a URL, log line,
              // or exported file.
              'x-shopify-access-token': this.token,
            },
            body: JSON.stringify({ query, variables }),
          });
        } catch (err) {
          // "fetch failed" on its own does not say whether the run is safe to start again.
          throw new Error(
            `could not reach ${this.storeDomain}: ${err instanceof Error ? err.message : String(err)} — ` +
              RESUME_HINT,
          );
        }
        if (res.status === 429) {
          // Resource-based throttling (productCreate/productVariant*) is the
          // only place Shopify documents a real 429. Retry a bounded number of
          // times — the old code recursed forever — and then stop with the
          // resume hint rather than hammering the store.
          const retryAfter = Math.min(Number(res.headers.get('retry-after')) || 1, 30);
          throw Object.assign(new Error(`Shopify API 429 (Retry-After ${retryAfter}s) — ${RESUME_HINT}`), {
            retryAfterSeconds: retryAfter,
          });
        }
        if (!res.ok && res.status >= 500) {
          // Not retried in this process: the run ends here and a re-run resumes.
          throw new Error(`Shopify API ${res.status} — ${RESUME_HINT}`);
        }
        if (!res.ok) {
          // 401/403/404 are answers too, and their bodies are not always JSON.
          const text = await res.text().catch(() => '');
          throw new Error(
            `Shopify API ${res.status} ${res.statusText} — check SHOPIFY_STORE_DOMAIN, SHOPIFY_ADMIN_TOKEN and the ` +
              `custom app's scopes. Shopify said: ${text.slice(0, 300) || '(empty response)'}`,
          );
        }
        const body = (await res.json()) as GraphqlResult;
        // Read the header after the body on purpose: a fall-forward is a
        // property of the whole response, and this way an unreadable body
        // (an auth failure's non-JSON error page) surfaces first.
        return { ...body, apiVersion: res.headers.get(SERVED_VERSION_HEADER) };
      });
  }

  async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    await this.limiter.ready();
    for (let attempt = 1; attempt <= 5; attempt++) {
      let result: GraphqlResult;
      try {
        result = await this.transport!(query, variables);
      } catch (err) {
        const retryAfter = (err as { retryAfterSeconds?: number }).retryAfterSeconds;
        if (!retryAfter || attempt === 5) throw err;
        await new Promise((r) => setTimeout(r, retryAfter * 1000));
        continue;
      }
      // Before anything is read out of the response: a different version than
      // the one these documents were verified against voids that verification.
      assertServedVersion(result.apiVersion);
      const hasErrors = Array.isArray(result.errors) && result.errors.length > 0;
      const msg = (result.errors?.[0]?.message ?? '').toLowerCase();
      // Shopify reports cost throttling as a 200 with an errors[].extensions.code
      // of THROTTLED — not a 429 — so the code is the primary signal; the
      // message match stays as a fallback for older responses.
      const throttled =
        hasErrors &&
        (result.errors!.some((e) => e.extensions?.code === 'THROTTLED') ||
          /too many|rate|throttl|internal/i.test(msg));
      // Transient (throttled/5xx-ish) errors are retried with backoff;
      // permanent ones (validation) are thrown so the caller can stop.
      if (hasErrors && !throttled) {
        throw new Error(`GraphQL error: ${result.errors!.map((e) => e.message).join('; ')}`);
      }
      if (!hasErrors) {
        // A bad token comes back as no `data` at all (Shopify's `errors` there
        // is not always a list). Handing `undefined` to a phase would crash it
        // on the first field read, with nothing to say why.
        if (result.data === undefined || result.data === null) {
          throw new Error(
            `Shopify returned no data for this request — check SHOPIFY_ADMIN_TOKEN and the custom app's scopes. ` +
              `Answer: ${JSON.stringify(result.errors ?? result).slice(0, 300)}`,
          );
        }
        return result.data as T;
      }
      // Throttled: back off (1s, 2s, 4s, 8s) then retry.
      await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempt, 8000)));
      this.log(`throttled, backing off before attempt ${attempt + 1}`);
    }
    throw new Error(`Shopify API kept throttling after 5 attempts — ${RESUME_HINT}`);
  }

  /**
   * Confirm the store serves the pinned version BEFORE anything is written.
   *
   * A cheap read, so a run whose first phase is a mutation cannot execute that
   * mutation against a fallen-forward version and only find out afterwards.
   * Needs `read_products`, which every product, collection, or metafield phase
   * needs anyway.
   */
  async verifyApiVersion(): Promise<void> {
    await this.graphql(PRODUCTS_LIST_QUERY, { first: 1 });
  }
}
