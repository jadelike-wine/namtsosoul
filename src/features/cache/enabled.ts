import { env } from 'cloudflare:workers';

/**
 * Is Workers Caching (the Worker entrypoint cache) enabled for THIS deployed
 * version?
 *
 * `cache.enabled` lives in `wrangler.jsonc`, which the runtime cannot read, so
 * the deploy carries its value in as `CACHE_ENABLED` alongside it. The two are
 * kept honest mechanically: `scripts/deploy.mjs` refuses to deploy when they
 * disagree (see `deploymentCacheConfig`), so the flag a request reads is the
 * configuration the version was deployed with — not an assumption about a
 * clone's config file.
 *
 * Default false on purpose: a store that never turns caching on does no purge
 * work at all, and an instance whose deploy predates this flag keeps the safe
 * reading (nothing is cached, nothing to invalidate).
 */
export function cacheEnabled(value: string | undefined = env.CACHE_ENABLED): boolean {
  return value === 'true';
}
