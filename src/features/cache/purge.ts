import { cache } from 'cloudflare:workers';
import { cacheEnabled } from './enabled';
import { normalizeCacheTags, productCacheTags } from './tags';

export interface CachePurger {
  purge(options: CachePurgeOptions): Promise<CachePurgeResult>;
}

/**
 * What happened to a content mutation's cache invalidation.
 *
 * `skipped` is not a failure: Workers Caching is off for this Worker, so
 * nothing is stored and there is nothing to invalidate. `failed` means the
 * Worker cache IS storing responses and we could not invalidate them — the
 * write is committed, but a shopper can keep seeing the previous response.
 */
export type CacheInvalidation = 'purged' | 'skipped' | 'failed';

export interface CacheInvalidationResult {
  status: CacheInvalidation;
  /** Populated only for `failed`, for the caller's diagnostics. */
  errors?: unknown;
}

const purged: CacheInvalidationResult = { status: 'purged' };
const skipped: CacheInvalidationResult = { status: 'skipped' };
const failed = (errors: unknown): CacheInvalidationResult => ({ status: 'failed', errors });

function purgeFailure(
  mode: 'tags' | 'stock-tags' | 'everything',
  errors: CachePurgeError[] | unknown,
): void {
  console.error(
    JSON.stringify({
      event: 'workers_cache_purge_failed',
      mode,
      errors,
    }),
  );
}

/**
 * Structural check, not a guess: when Workers Caching is not enabled for the
 * Worker there is no purge plane to call, and the runtime exposes no `purge`
 * on the `cache` binding. Cheap and side-effect free, so it runs before the
 * configuration switch is trusted.
 */
function purgerAvailable(purger: CachePurger): boolean {
  return typeof purger?.purge === 'function';
}

/**
 * Invalidate low-frequency content mutations synchronously after their D1
 * write, and REPORT the outcome instead of throwing.
 *
 * The write has already committed by the time this runs, so throwing here can
 * only turn a successful save into a bare HTTP 500 — the merchant retries and
 * duplicates the product. Callers therefore get a status and decide how to
 * tell the merchant what actually happened:
 *
 * - `skipped` — Workers Caching is off (see `cacheEnabled`); no purge attempted.
 * - `purged`  — the tag purge landed, or the documented whole-cache fallback did.
 * - `failed`  — Cloudflare rejected both; logged structurally, and the caller
 *               must say the cache was not refreshed rather than claim success.
 */
export async function invalidateCacheTags(
  tags: Iterable<string>,
  purger: CachePurger = cache,
  isEnabled: () => boolean = cacheEnabled,
): Promise<CacheInvalidationResult> {
  // Validated before the switch: an invalid tag is a programming error, and it
  // must surface even on an instance that has caching turned off.
  const normalized = normalizeCacheTags(tags);
  if (normalized.length === 0) return skipped;
  if (!isEnabled()) return skipped;
  if (!purgerAvailable(purger)) {
    // Configured as enabled but this runtime has no purge plane (local dev, or
    // a config that drifted). Treat it as a real miss: the merchant is told the
    // cache was not refreshed instead of being told a lie.
    purgeFailure('tags', 'The Workers cache purge API is unavailable in this runtime.');
    return failed('Cache purge API unavailable.');
  }

  try {
    const result = await purger.purge({ tags: normalized });
    if (result.success) return purged;
    purgeFailure('tags', result.errors);
  } catch (error) {
    purgeFailure('tags', error instanceof Error ? error.message : String(error));
  }

  try {
    const fallback = await purger.purge({ purgeEverything: true });
    if (fallback.success) return purged;
    purgeFailure('everything', fallback.errors);
    return failed(fallback.errors);
  } catch (error) {
    purgeFailure('everything', error instanceof Error ? error.message : String(error));
    return failed(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Strict variant: throws when the cache could not be invalidated. Only for
 * callers that are themselves a cache-management action — a deployment purge
 * that must fail loudly — never for a content write, whose D1 row is already
 * committed.
 */
export async function purgeCacheTags(
  tags: Iterable<string>,
  purger: CachePurger = cache,
  isEnabled: () => boolean = cacheEnabled,
): Promise<void> {
  const outcome = await invalidateCacheTags(tags, purger, isEnabled);
  if (outcome.status === 'failed') {
    throw new Error('The data was saved, but the Workers cache could not be invalidated.');
  }
}

export function purgeProductCache(
  productPublicIds: Iterable<string | null | undefined>,
  purger?: CachePurger,
  isEnabled?: () => boolean,
): Promise<void> {
  return purgeCacheTags(productCacheTags(productPublicIds), purger, isEnabled);
}

/** Purge the owning Worker entrypoint's complete cache after a deployment. */
export async function purgeEntireCache(
  purger: CachePurger = cache,
): Promise<void> {
  if (!purgerAvailable(purger)) {
    purgeFailure('everything', 'The Workers cache purge API is unavailable in this runtime.');
    throw new Error('The Workers cache could not be purged.');
  }
  try {
    const result = await purger.purge({ purgeEverything: true });
    if (result.success) return;
    purgeFailure('everything', result.errors);
  } catch (error) {
    purgeFailure('everything', error instanceof Error ? error.message : String(error));
  }
  throw new Error('The Workers cache could not be purged.');
}

/**
 * Inventory transitions are checkout-frequency events. Purge only the narrow
 * product tags and never fall back to purge-everything: if Cloudflare rate
 * limits this best-effort request, the bounded shared TTL is the safety net.
 */
export async function purgeStockProductCache(
  productPublicIds: Iterable<string | null | undefined>,
  purger: CachePurger = cache,
  isEnabled: () => boolean = cacheEnabled,
): Promise<void> {
  const tags = productCacheTags(productPublicIds);
  if (tags.length === 0) return;
  // A checkout must never pay for a purge plane that does not exist.
  if (!isEnabled() || !purgerAvailable(purger)) return;

  try {
    const result = await purger.purge({ tags });
    if (result.success) return;
    purgeFailure('stock-tags', result.errors);
  } catch (error) {
    purgeFailure('stock-tags', error instanceof Error ? error.message : String(error));
  }
}
