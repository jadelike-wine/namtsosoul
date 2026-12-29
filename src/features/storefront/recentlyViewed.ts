/**
 * Recently-viewed list logic (phase 1, localStorage only — see
 * recent-audit.md option A). Pure functions so the storage rules are
 * unit-testable; the Astro component owns the actual localStorage/fetch.
 *
 * Only product slugs are stored, newest first, capped. Nothing leaves the
 * browser: no cookie, no server record, so shared-cache pages stay shared.
 */
export const RECENTLY_VIEWED_KEY = 'minshop-recently-viewed';
export const RECENTLY_VIEWED_MAX = 12;

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Parse the stored JSON defensively: anything unexpected reads as empty. */
export function parseRecentlyViewed(raw: string | null): string[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of parsed) {
    if (typeof item !== 'string' || !SLUG_RE.test(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= RECENTLY_VIEWED_MAX) break;
  }
  return out;
}

/** Record a view: slug moves to the front, list capped. Invalid slug = no-op. */
export function recordRecentlyViewed(list: string[], slug: string): string[] {
  if (!SLUG_RE.test(slug)) return list;
  return [slug, ...list.filter((item) => item !== slug)].slice(0, RECENTLY_VIEWED_MAX);
}

/**
 * Drop slugs the catalog no longer returns (delisted/deleted) so the stored
 * list self-cleans. Sold-out products stay — the shopper viewed them and the
 * badge tells them the state. `valid` is the set of slugs the public
 * catalog API returned.
 */
export function pruneRecentlyViewed(list: string[], valid: ReadonlySet<string>): string[] {
  return list.filter((slug) => valid.has(slug));
}
