import type { D1Database } from '@cloudflare/workers-types';
import { withPublicId } from '../ids/publicId';
import type { Product } from './db';
import type { ProductVariant } from './variants';

export interface StyleImage {
  style_id: number;
  id: number;
  public_id: string | null;
  image_key: string;
}

/** Image order follows the product gallery. The first is the Style thumbnail. */
export async function styleImages(db: D1Database, styleIds: number[]) {
  if (!styleIds.length) return [];
  const { results } = await db.prepare(`SELECT si.style_id, i.id, i.public_id, i.image_key
    FROM product_style_images si JOIN product_images i ON i.id = si.image_id
    WHERE si.style_id IN (SELECT value FROM json_each(?))
    ORDER BY i.position, i.id`).bind(JSON.stringify(styleIds)).all<StyleImage>();
  return results ?? [];
}

export interface StyleSummary {
  product_id: number;
  price_cents: number | null;
  in_stock: number;
}

export async function styleSummaries(db: D1Database, productIds: number[]) {
  if (!productIds.length) return new Map<number, StyleSummary>();
  const { results } = await db.prepare(`SELECT product_id,
      MIN(CASE WHEN active = 1 THEN price_cents END) AS price_cents,
      MAX(CASE WHEN active = 1 AND stock > 0 THEN 1 ELSE 0 END) AS in_stock
    FROM product_variants WHERE is_style = 1 AND product_id IN (SELECT value FROM json_each(?))
    GROUP BY product_id`).bind(JSON.stringify(productIds)).all<StyleSummary>();
  return new Map((results ?? []).map((row) => [row.product_id, row]));
}

/**
 * The one purchasability/price summary every card and home-section filter
 * shares, so a product can never read in-stock on its card yet be filtered
 * out of a section (or the reverse).
 *
 * Pool rules mirror the product page and cart: when style rows exist they are
 * the purchasable units (size variants only refine a style), otherwise the
 * ordinary variants are, otherwise the product row itself. A variant drawing
 * on the shared pool (`stock_shared = 1`) is purchasable while the product
 * stock lasts, matching `availableStock` in stock.ts.
 */
export interface VariantSummary {
  product_id: number;
  /** Lowest purchasable variant price; falls back to the lowest active
   *  variant price when sold out, then the product price. */
  price_cents: number;
  /** Compare-at of the variant that set `price_cents` (product-level fallback),
   *  or null when none is authored. Display pass-through only. */
  compare_at_cents: number | null;
  /** True when purchasable variant prices differ (the "From" case). */
  price_varies: boolean;
  /** True when at least one purchasable unit exists. */
  in_stock: boolean;
  /** True when distinct purchasable pools total 1-5 units (boolean only,
   *  never the count, matching the detail page's low-stock caliber). */
  low_stock: boolean;
}

type SummaryProduct = Pick<Product, 'id' | 'stock' | 'price_cents' | 'compare_at_cents'>;
type SummaryVariant = Pick<
  ProductVariant,
  'product_id' | 'price_cents' | 'compare_at_cents' | 'stock' | 'active' | 'is_style' | 'stock_shared'
>;

/** Pure summary for one product from its variant rows (any active state). */
export function summarizeVariants(
  product: SummaryProduct,
  rows: readonly SummaryVariant[],
): VariantSummary {
  const styles = rows.filter((row) => row.is_style === 1);
  const pool = (styles.length ? styles : rows).filter((row) => row.active === 1);
  if (!pool.length) {
    // No purchasable variant rows: the product row is the unit. A product
    // whose styles are all disabled lands here too and stays sold out,
    // because its own stock is not what a style purchase draws on.
    const hasStyles = styles.length > 0;
    return {
      product_id: product.id,
      price_cents: product.price_cents,
      compare_at_cents: product.compare_at_cents ?? null,
      price_varies: false,
      in_stock: !hasStyles && product.stock > 0,
      low_stock: !hasStyles && product.stock >= 1 && product.stock <= 5,
    };
  }
  const purchasable = pool.filter(
    (row) => (row.stock_shared === 1 ? product.stock : row.stock ?? 0) > 0,
  );
  const priced = purchasable.length ? purchasable : pool;
  const cheapest = priced.reduce((min, row) => (row.price_cents < min.price_cents ? row : min));
  return {
    product_id: product.id,
    price_cents: cheapest.price_cents,
    compare_at_cents: cheapest.compare_at_cents ?? product.compare_at_cents ?? null,
    price_varies: priced.some((row) => row.price_cents !== cheapest.price_cents),
    in_stock: purchasable.length > 0,
    low_stock: (() => {
      let total = 0;
      let sharedCounted = false;
      for (const row of purchasable) {
        if (row.stock_shared === 1) {
          if (!sharedCounted) { total += product.stock; sharedCounted = true; }
        } else total += row.stock ?? 0;
      }
      return total >= 1 && total <= 5;
    })(),
  };
}

/** Batched summaries for a product list: one variant read for the whole set. */
export async function variantSummaries(
  db: D1Database,
  products: readonly SummaryProduct[],
): Promise<Map<number, VariantSummary>> {
  if (!products.length) return new Map();
  const { results } = await db.prepare(
    `SELECT product_id, price_cents, compare_at_cents, stock, active, is_style, stock_shared
     FROM product_variants WHERE product_id IN (SELECT value FROM json_each(?))`,
  ).bind(JSON.stringify(products.map((product) => product.id))).all<SummaryVariant>();
  const byProduct = new Map<number, SummaryVariant[]>();
  for (const row of results ?? []) {
    const existing = byProduct.get(row.product_id);
    if (existing) existing.push(row);
    else byProduct.set(row.product_id, [row]);
  }
  return new Map(
    products.map((product) => [product.id, summarizeVariants(product, byProduct.get(product.id) ?? [])]),
  );
}

export function optionsAreSizes(product: Pick<Product, 'variant_label'>, variants: ProductVariant[]) {
  return /\bsize\b|尺码|尺寸/i.test(product.variant_label ?? '') ||
    variants.every((variant) => variant.size_kind === 1 || variant.size_kind === 2);
}

export interface StyleEdit {
  label: string;
  price: number;
  stock: number;
  initialStock: number | null;
  active: number;
  position: number;
  description: string | null;
  images: number[];
}

export async function saveStyle(db: D1Database, productId: number, publicId: string | null, edit: StyleEdit) {
  const write = async (id: string) => {
    const writeRow = publicId
      ? db.prepare(`UPDATE product_variants SET label = ?, price_cents = ?, position = ?, active = ?,
          short_description = ?, stock = CASE
            WHEN ? = ? THEN stock WHEN stock = ? THEN ? ELSE NULL END
        WHERE product_id = ? AND public_id = ? AND is_style = 1`)
        .bind(edit.label, edit.price, edit.position, edit.active, edit.description,
          edit.stock, edit.initialStock, edit.initialStock, edit.stock, productId, id)
      : db.prepare(`INSERT INTO product_variants (product_id, public_id, is_style, label, price_cents,
          position, active, short_description, stock) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`)
        .bind(productId, id, edit.label, edit.price, edit.position, edit.active, edit.description, edit.stock);
    const styleRow = 'SELECT id FROM product_variants WHERE product_id = ? AND public_id = ? AND is_style = 1';
    await db.batch([
      writeRow,
      db.prepare(`DELETE FROM product_style_images WHERE style_id = (${styleRow})`).bind(productId, id),
      db.prepare(`INSERT INTO product_style_images (style_id, image_id)
        SELECT (${styleRow}), id FROM product_images
        WHERE product_id = ? AND id IN (SELECT value FROM json_each(?))`)
        .bind(productId, id, productId, JSON.stringify(edit.images)),
    ]);
  };
  if (publicId) await write(publicId);
  else await withPublicId('variant', write);
}
