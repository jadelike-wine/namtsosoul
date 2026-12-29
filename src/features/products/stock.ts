/** Low-stock threshold for the customer-facing "Low stock" bucket. */
export const LOW_STOCK = 5;

export type StockState = 'out' | 'low' | 'in';
/**
 * Total purchasable units across distinct inventory pools, as a SQL
 * expression against a products alias — the admin counterpart of
 * summarizeVariants() in styles.ts. Style rows are the pool when any exist
 * (all-disabled styles = 0, never falling back to the product row),
 * otherwise active ordinary variants, otherwise the product row itself.
 * Shared-pool variants count the product stock once; non-positive variant
 * rows contribute nothing. Admin stock display/filter/sort/dashboard all
 * read this so they can never disagree with the storefront again (audit 30:
 * variant products showed "0 left" in admin while selling, or "plenty"
 * while sold out).
 */
export function poolStockExpr(alias: string): string {
  return `(CASE
    WHEN EXISTS (SELECT 1 FROM product_variants pv
                  WHERE pv.product_id = ${alias}.id AND (pv.is_style = 1 OR pv.active = 1))
    THEN (SELECT COALESCE(SUM(CASE WHEN v.stock_shared = 1 OR v.stock <= 0 THEN 0 ELSE v.stock END), 0)
               + CASE WHEN MAX(v.stock_shared) = 1 AND ${alias}.stock > 0 THEN ${alias}.stock ELSE 0 END
            FROM product_variants v
           WHERE v.product_id = ${alias}.id AND v.active = 1
             AND (v.is_style = 1 OR NOT EXISTS (
               SELECT 1 FROM product_variants s
                WHERE s.product_id = ${alias}.id AND s.is_style = 1)))
    ELSE MAX(${alias}.stock, 0) END)`;
}

export type StockTransitionPurger = (publicIds: string[]) => Promise<void>;

/** A shared option draws on the product's single finite inventory pool. */
export function availableStock(
  product: { stock: number },
  variant: { stock: number; stock_shared?: number } | null | undefined,
): number {
  return variant && variant.stock_shared !== 1 ? variant.stock : product.stock;
}

/** Classify stock for display: out (0), low (≤ LOW_STOCK), or in stock. */
export function stockState(stock: number): StockState {
  if (stock <= 0) return 'out';
  if (stock <= LOW_STOCK) return 'low';
  return 'in';
}

/** True when the total purchasable units across distinct inventory pools
 *  (shared pools counted once by the caller) sit in the low bucket. Exact
 *  counts stay server-side; only this boolean reaches the page. */
export function poolsLowStock(pools: readonly number[]): boolean {
  const total = pools.reduce((sum, n) => sum + Math.max(0, n), 0);
  return total > 0 && total <= LOW_STOCK;
}

/**
 * Products render in/low/out; individual variants render available/sold-out.
 * Exact quantities are deliberately absent, so changes within a bucket do not
 * require invalidating cached catalog responses.
 */
export function visibleStockChanged(
  hasVariant: boolean,
  before: number,
  after: number,
): boolean {
  return hasVariant
    ? (before > 0) !== (after > 0)
    : stockState(before) !== stockState(after);
}
