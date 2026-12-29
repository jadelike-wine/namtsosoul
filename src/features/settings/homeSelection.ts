/**
 * Admin-configured KAILASH SELECTION picks: one ordered JSON array of product
 * row IDs in settings (`home_selection_product_ids`), edited atomically like
 * the hero slides document — no migration, no new table. Order is display
 * order; the home loader still applies its sold-out/service/duplicate filters
 * on top, so a stale or ineligible pick is skipped, never rendered broken.
 *
 * Absent and malformed both parse to an empty list: the section then falls
 * back to featured/selection tags and newest backfill, which is always safe
 * to render. The admin page (/admin/home-selection) writes through this
 * contract; its save validation lives here too (validateHomeSelectionPicks)
 * so the page and any future endpoint share one rule set.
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

/**
 * Validate admin save input: ordered `pick_id` form values (numeric row
 * ids, as the admin page submits them). Strict, unlike the storage
 * parser: malformed, unknown, duplicate and over-cap picks are errors
 * the merchant sees, never silent drops. Valid picks are still returned
 * in order so the page can re-render what would have saved. The cap is
 * HOME_SELECTION_MAX (60) — the section shows 6, the rest are backfill.
 * Inactive/sold-out/service picks are NOT errors: they stay configured
 * and the home loader skips them.
 */
export function validateHomeSelectionPicks(
  submitted: readonly string[],
  knownIds: ReadonlySet<number>,
): { pickIds: number[]; errors: string[] } {
  const seen = new Set<number>();
  const pickIds: number[] = [];
  const errors: string[] = [];
  for (const value of submitted) {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0 || String(id) !== value.trim()) {
      errors.push(`Invalid product id: ${value}`);
    } else if (!knownIds.has(id)) {
      errors.push(`Product ${id} no longer exists; remove it and save again.`);
    } else if (seen.has(id)) {
      errors.push(`Product ${id} is listed more than once.`);
    } else {
      seen.add(id);
      pickIds.push(id);
    }
  }
  if (pickIds.length > HOME_SELECTION_MAX) {
    errors.push(
      `At most ${HOME_SELECTION_MAX} picks can be saved (the section shows 6; the rest are backfill).`,
    );
  }
  return { pickIds, errors };
}

/**
 * Stored pick ids whose product no longer exists (deleted since the picks
 * were saved). They render nowhere and the next save drops them silently,
 * so the admin page names the count instead of letting the selection
 * quietly shrink.
 */
export function missingHomeSelectionIds(
  pickIds: readonly number[],
  knownIds: ReadonlySet<number>,
): number[] {
  return pickIds.filter((id) => !knownIds.has(id));
}
