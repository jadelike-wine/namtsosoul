import { poolStockExpr } from './stock';

// Whitelisted sort columns. The query param `sort` maps to a fixed column name
// here, so user input is never interpolated into SQL.
const COLUMNS: Record<string, string> = {
  newest: 'created_at',
  created: 'created_at',
  name: 'name',
  price: 'price_cents',
  stock: 'pool_stock', // pool total alias from listAllProducts, not raw products.stock
  sold: 'sold', // aggregate alias from listAllProducts (units sold, paid orders)
  active: 'active',
  id: 'id',
};

/** Build a safe `ORDER BY` clause from query params (whitelisted col + direction). */
export function orderByClause(
  sort: string | null,
  dir: string | null,
  fallback: { col: string; dir: 'ASC' | 'DESC' } = { col: 'created_at', dir: 'DESC' },
): string {
  const col = (sort && COLUMNS[sort]) || fallback.col;
  const d =
    dir?.toLowerCase() === 'asc' ? 'ASC' : dir?.toLowerCase() === 'desc' ? 'DESC' : fallback.dir;
  const collate = col === 'name' ? ' COLLATE NOCASE' : ''; // case-insensitive name sort
  // Tiebreak on the unique id (same direction) so equal values still sort
  // deterministically AND flip with direction — e.g. products seeded with the same
  // created_at would otherwise look identical for "Newest" ascending vs descending.
  const tiebreak = col === 'id' ? '' : `, id ${d}`;
  return `${col}${collate} ${d}${tiebreak}`;
}

/**
 * Preset storefront sort options (rendered as links). One entry per field — `dir`
 * is the DEFAULT direction applied when you first pick that field; clicking an
 * already-active field toggles it (the arrow flips), so a field never appears twice.
 */
export const STORE_SORTS: { sort: string; dir: 'asc' | 'desc'; label: string }[] = [
  { sort: 'newest', dir: 'desc', label: 'Newest' },
  { sort: 'price', dir: 'asc', label: 'Price' },
  { sort: 'name', dir: 'asc', label: 'Name' },
];

export type StoreSort = 'newest' | 'price' | 'name';

/** Natural first-click direction for each storefront field. Bare links such
 * as `?sort=price` use the same direction as clicking Price in the UI. */
export function defaultStoreSortDir(sort: StoreSort): 'asc' | 'desc' {
  return sort === 'newest' ? 'desc' : 'asc';
}

export interface StoreSortQuery {
  sort: StoreSort;
  dir: 'asc' | 'desc';
}

/**
 * The price a shopper sees on the card, as an ORDER BY expression: the
 * cheapest purchasable variant (styles pool when the product has styles,
 * shared stock drawn on the product row), falling back to the cheapest
 * active variant when none is purchasable, then the product row itself.
 * Mirrors summarizeVariants() in styles.ts — sorting by the raw
 * products.price_cents put a "From $88" card wherever its base price fell,
 * so the grid visibly disagreed with its own price order whenever variant
 * prices differed from the base. `alias` is the products table alias in
 * the caller's query ('products' unaliased, 'p' in category reads).
 */
export function cardPriceOrderExpr(alias: string): string {
  const pool = `v.product_id = ${alias}.id AND v.active = 1
      AND (v.is_style = 1 OR NOT EXISTS (
        SELECT 1 FROM product_variants s
         WHERE s.product_id = ${alias}.id AND s.is_style = 1))`;
  return `COALESCE(
    (SELECT MIN(v.price_cents) FROM product_variants v
      WHERE ${pool}
        AND (CASE WHEN v.stock_shared = 1 THEN ${alias}.stock ELSE v.stock END) > 0),
    (SELECT MIN(v.price_cents) FROM product_variants v WHERE ${pool}),
    ${alias}.price_cents)`;
}

/**
 * Storefront ORDER BY: like orderByClause, except price sorts by the card
 * price (above) instead of the base column. Admin keeps the base column —
 * its list shows base prices, so its sort matches what it displays.
 */
export function storeOrderByClause(
  sort: string | null,
  dir: string | null,
  alias: string,
): string {
  const { sort: field, dir: direction } = parseStoreSortQuery(sort, dir);
  const d = direction === 'asc' ? 'ASC' : 'DESC';
  if (field === 'price') return `${cardPriceOrderExpr(alias)} ${d}, ${alias}.id ${d}`;
  if (field === 'newest' && direction === 'desc') {
    // Default listing (audit 408): sold-out products sink below purchasable
    // ones instead of mixing into the front of the grid; within each group
    // newest-first is unchanged. Purchasability uses the shared inventory
    // pool expression so the order agrees with the card's sold-out pill.
    // Services/digital goods (requires_shipping = 0) never sink — they are
    // not stock-bound. Explicit price/name/oldest sorts keep pure semantics.
    const soldOut = `(CASE WHEN ${alias}.requires_shipping = 1 AND ${poolStockExpr(alias)} <= 0 THEN 1 ELSE 0 END)`;
    return `${soldOut} ASC, ${alias}.created_at DESC, ${alias}.id DESC`;
  }
  return orderByClause(field, direction);
}

/**
 * Canonical storefront sorting. Admin-only columns such as stock/sold stay
 * unavailable on public pages, and equivalent invalid/default query strings
 * collapse to one edge-cache key.
 */
export function parseStoreSortQuery(
  sort: string | null,
  dir: string | null,
): StoreSortQuery {
  const normalizedSort: StoreSort =
    sort === 'price' || sort === 'name' || sort === 'newest' ? sort : 'newest';
  const rawDir = dir?.toLowerCase();
  const normalizedDir =
    rawDir === 'asc' || rawDir === 'desc' ? rawDir : defaultStoreSortDir(normalizedSort);
  return { sort: normalizedSort, dir: normalizedDir };
}
