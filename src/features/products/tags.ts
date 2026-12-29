import { materialTagList, NON_MATERIAL_TAGS } from './form';

export interface TagSummary {
  /** First-seen spelling; case variants of the same tag merge into one row. */
  tag: string;
  /** Products carrying the tag, active or not. */
  products: number;
  /** Of those, how many are active (storefront-visible). */
  activeProducts: number;
  /**
   * Curation marker (featured / selection / 精选 / new …), not material
   * copy: markers steer the home SELECTION pool and never render as chips.
   */
  marker: boolean;
}

/**
 * Read-only tag inventory for the admin: every distinct tag across the
 * catalog with its product count, so spelling drift (`Turquoise` vs
 * `turquoise`) and marker usage are visible without opening each product.
 * Pure — the caller supplies the raw `tags`/`active` rows.
 */
export function summarizeTags(
  rows: { tags: string | null; active: number }[],
): TagSummary[] {
  const byKey = new Map<string, TagSummary>();
  for (const row of rows) {
    // One product counts once per tag even if its stored list repeats it.
    const seen = new Set<string>();
    for (const tag of materialTagList(row.tags)) {
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = byKey.get(key) ?? {
        tag,
        products: 0,
        activeProducts: 0,
        marker: NON_MATERIAL_TAGS.has(key),
      };
      entry.products += 1;
      if (row.active) entry.activeProducts += 1;
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => b.products - a.products || a.tag.localeCompare(b.tag),
  );
}
