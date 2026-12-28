/**
 * Admin-configured KAILASH SELECTION picks: one ordered JSON array of product
 * row IDs in settings (`home_selection_product_ids`), edited atomically like
 * the hero slides document — no migration, no new table. Order is display
 * order; the home loader still applies its sold-out/service/duplicate filters
 * on top, so a stale or ineligible pick is skipped, never rendered broken.
 *
 * Absent and malformed both parse to an empty list: the section then falls
 * back to featured/selection tags and newest backfill, which is always safe
 * to render. The admin configuration page is a separate task; this module is
 * the storage contract it will write through.
 */
export const HOME_SELECTION_KEY = 'home_selection_product_ids';

/** More picks than the section shows is fine (filters skip some), but bound
 *  the document so a bad write cannot bloat every homepage render. */
export const HOME_SELECTION_MAX = 60;

/** Parse the stored JSON array; anything unusable becomes an empty list. */
export function parseHomeSelectionIds(raw: string | null | undefined): number[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const value of parsed) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    ids.push(value);
    if (ids.length >= HOME_SELECTION_MAX) break;
  }
  return ids;
}

/** Serialize picks for storage; an empty list stores as null (row deleted). */
export function serializeHomeSelectionIds(ids: readonly number[]): string | null {
  const clean = parseHomeSelectionIds(JSON.stringify(ids));
  return clean.length ? JSON.stringify(clean) : null;
}
