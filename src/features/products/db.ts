import { isProductVideoKey } from '../media/url.ts';
import type { D1Database } from '@cloudflare/workers-types';
import { generatePublicId, withPublicId } from '../ids/publicId.ts';
import { poolStockExpr } from './stock.ts';
import { paidRealOrderSql } from '../orders/caliber.ts';

export interface Product {
  id: number;
  public_id: string | null;
  name: string;
  name_zh?: string | null;
  slug: string;
  description: string | null;
  /** Plain-text intro under the price; NULL = fall back to a description excerpt. */
  short_description: string | null;
  /** Comma-separated material tags (0040's Shopify-compatible column) shown as chips. */
  tags: string | null;
  /** Ordered name/value specs as JSON (`[{name, value}]`); NULL = none. */
  specs_json: string | null;
  /** Markdown for the "About the design" disclosure; NULL = not authored. */
  design_story: string | null;
  /** Operator/import-authored SEO copy (Shopify columns); NULL = derive
   *  from name/description. Consumed by the product page meta/og tags. */
  seo_title?: string | null;
  seo_description?: string | null;
  price_cents: number;
  /** Product-level compare-at price; variant rows override it. Display only. */
  compare_at_cents?: number | null;
  currency: string;
  image_key: string | null;
  stock: number;
  active: number;
  variant_label: string | null; // variant group display name (e.g. "Size"); null = no variants
  /** Packed item weight in grams; NULL = unknown (never "zero" — see 0030). */
  weight_grams: number | null;
  /** 0 = digital/no fulfillment: excluded from shipment weight and from the
   *  missing-weight check, so a mixed cart can still check out. */
  requires_shipping: number;
  file_key: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size_bytes: number | null;
  /** Precomputed semantic neighbours as a JSON id array; null = not computed yet
   *  (see migration 0024 / features/search relatedIds). */
  related_ids: string | null;
  created_at: string;
}

/** Scalar fields parsed from the product form (image handled separately). */
export interface ProductFields {
  name: string;
  name_zh?: string | null;
  description: string | null;
  short_description: string | null;
  tags: string | null;
  specs_json: string | null;
  design_story: string | null;
  price_cents: number;
  currency: string;
  stock: number;
  active: number;
  weight_grams: number | null;
  requires_shipping: number;
}

/** Full input for create/update — form fields plus resolved image key + slug. */
export interface ProductInput extends ProductFields {
  image_key: string | null;
  slug: string;
}

/** A page of active products for the storefront, newest first. */
export async function listProducts(
  db: D1Database,
  limit: number,
  offset = 0,
  orderBy = 'created_at DESC',
): Promise<Product[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM products WHERE active = 1 ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    )
    .bind(limit, offset)
    .all<Product>();
  return results ?? [];
}

/**
 * KAILASH SELECTION candidates, newest first: every admin-configured pick and
 * every featured/selection-tagged product in the whole catalog (however old),
 * plus the newest `fillLimit` active products as backfill. Ordering into
 * configured → tagged → backfill, and the sold-out/service/duplicate filters,
 * are the home loader's job; this read only guarantees the pool is complete.
 */
export async function listSelectionCandidates(
  db: D1Database,
  configuredIds: readonly number[],
  fillLimit: number,
): Promise<Product[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM products
       WHERE active = 1 AND (
         id IN (SELECT value FROM json_each(?))
         OR ',' || replace(lower(coalesce(tags, '')), ' ', '') || ',' LIKE '%,featured,%'
         OR ',' || replace(lower(coalesce(tags, '')), ' ', '') || ',' LIKE '%,selection,%'
         OR ',' || replace(coalesce(tags, ''), ' ', '') || ',' LIKE '%,精选,%'
         OR id IN (SELECT id FROM products WHERE active = 1 ORDER BY created_at DESC, id DESC LIMIT ?)
       )
       ORDER BY created_at DESC, id DESC`,
    )
    .bind(JSON.stringify(configuredIds), fillLimit)
    .all<Product>();
  return results ?? [];
}

/** Total active products (for pagination). */
export async function countProducts(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM products WHERE active = 1')
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** A product row plus its lifetime units sold (paid orders only). */
export interface AdminProduct extends Product {
  sold: number;
  /** Purchasable pool total (poolStockExpr) — what the admin stock column,
   *  filter and sort read, matching the storefront caliber. */
  pool_stock: number;
}

/**
 * A page of all products (including inactive) for the admin view, each with a
 * `sold` count (sum of quantities across paid, non-demo orders — the same
 * demo exclusion every dashboard aggregate applies). The correlated subquery
 * keeps `sold` sortable via the same ORDER BY whitelist as the other columns.
 */
/**
 * A prebuilt WHERE clause and its bound values, from features/products/filter.ts.
 * Pass the SAME value to listAllProducts and countAllProducts.
 */
export interface ProductFilter {
  where: string;
  params: string[];
}
const EMPTY_PRODUCT_FILTER: ProductFilter = { where: '', params: [] };

export async function listAllProducts(
  db: D1Database,
  limit: number,
  offset = 0,
  orderBy = 'created_at DESC',
  filter: ProductFilter = EMPTY_PRODUCT_FILTER,
): Promise<AdminProduct[]> {
  const { results } = await db
    .prepare(
      `SELECT p.*,
              ${poolStockExpr('p')} AS pool_stock,
              COALESCE((
                SELECT SUM(oi.quantity)
                  FROM order_items oi
                  JOIN orders o ON o.id = oi.order_id
                 WHERE oi.product_id = p.id AND ${paidRealOrderSql('o')}
              ), 0) AS sold
         FROM products p
        ${filter.where}
        ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    )
    .bind(...filter.params, limit, offset)
    .all<AdminProduct>();
  return results ?? [];
}

/** Total products including inactive (for admin pagination). */
export async function countAllProducts(
  db: D1Database,
  filter: ProductFilter = EMPTY_PRODUCT_FILTER,
): Promise<number> {
  // Aliased `p` even without a join: the filter fragments are written against
  // the same alias listAllProducts uses, so one clause serves both queries.
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM products p ${filter.where}`)
    .bind(...filter.params)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Stable keyset page for catalog-wide background/admin jobs. Unlike the admin
 * table query this does not calculate sales totals, and unlike OFFSET pagination
 * it keeps making progress if rows are removed while a job is running.
 */
export async function listProductsAfterId(
  db: D1Database,
  afterId: number,
  limit: number,
): Promise<Product[]> {
  const { results } = await db
    .prepare('SELECT * FROM products WHERE id > ? ORDER BY id ASC LIMIT ?')
    .bind(afterId, limit)
    .all<Product>();
  return results ?? [];
}

/** Single product by id, or null if missing. */
/**
 * Active products for a list of ids, returned IN THE ORDER of `ids` (so a ranked
 * search — e.g. vector similarity — keeps its ordering). Missing/inactive dropped.
 */
/**
 * Parse the stored `related_ids` JSON. Returns null when it was never computed
 * (so the caller can backfill), or [] when computed and genuinely empty. Never
 * throws — a malformed value is treated as "not computed".
 */
export function parseRelatedIds(raw: string | null): number[] | null {
  if (raw == null) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((n): n is number => Number.isInteger(n) && n > 0);
  } catch {
    return null;
  }
}

/** Persist a product's precomputed semantic neighbours (see migration 0024). */
export async function setRelatedIds(
  db: D1Database,
  productId: number,
  ids: number[],
): Promise<void> {
  await db
    .prepare('UPDATE products SET related_ids = ? WHERE id = ?')
    .bind(JSON.stringify(ids), productId)
    .run();
}

export async function getProductsByIds(db: D1Database, ids: number[]): Promise<Product[]> {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM products WHERE id IN (${placeholders}) AND active = 1`)
    .bind(...ids)
    .all<Product>();
  const byId = new Map((results ?? []).map((p) => [p.id, p]));
  return ids.map((id) => byId.get(id)).filter((p): p is Product => p !== undefined);
}

/** Active products for many public IDs in one cart-resolution read. */
export async function getProductsByPublicIds(
  db: D1Database,
  publicIds: string[],
): Promise<Product[]> {
  if (publicIds.length === 0) return [];
  const placeholders = publicIds.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM products WHERE public_id IN (${placeholders}) AND active = 1`)
    .bind(...publicIds)
    .all<Product>();
  return results ?? [];
}

export async function getProduct(db: D1Database, id: number): Promise<Product | null> {
  return db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first<Product>();
}

export interface LowStockProduct extends Product {
  pool_stock: number;
}

/**
 * Active physical products whose purchasable pool total is at or below a
 * threshold, lowest first (for the dashboard). Pool caliber, not raw
 * products.stock: a variant product with stock on its variants is not
 * "0 left", and one whose variants are all out is not "plenty" (audit 30).
 * Services/digital goods (requires_shipping = 0) never occupy the list.
 */
export async function lowStockProducts(
  db: D1Database,
  threshold: number,
  limit = 8,
): Promise<LowStockProduct[]> {
  const pool = poolStockExpr('p');
  const { results } = await db
    .prepare(
      `SELECT p.*, ${pool} AS pool_stock FROM products p
        WHERE p.active = 1 AND p.requires_shipping = 1 AND ${pool} <= ?
        ORDER BY pool_stock ASC, p.name LIMIT ?`,
    )
    .bind(threshold, limit)
    .all<LowStockProduct>();
  return results ?? [];
}

/** How many products lowStockProducts would return without its limit. */
export async function countLowStockProducts(
  db: D1Database,
  threshold: number,
): Promise<number> {
  const pool = poolStockExpr('p');
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM products p
        WHERE p.active = 1 AND p.requires_shipping = 1 AND ${pool} <= ?`,
    )
    .bind(threshold)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** A row in the product image gallery. */
export interface ProductImageRow {
  id: number;
  product_id: number;
  image_key: string;
  position: number;
  alt: string | null;
  public_id: string | null;
}

/** All gallery images for a product, primary-ish first (by position). */
export async function listProductImages(
  db: D1Database,
  productId: number,
): Promise<ProductImageRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM product_images WHERE product_id = ? ORDER BY position, id')
    .bind(productId)
    .all<ProductImageRow>();
  return results ?? [];
}

/** The selected NEW DROPS images, read in one query for a bounded product list. */
export async function listNewDropsImages(db: D1Database, productIds: number[]): Promise<Map<number, ProductImageRow>> {
  if (productIds.length === 0) return new Map();
  const placeholders = productIds.map(() => '?').join(', ');
  const { results } = await db.prepare(
    `SELECT pi.* FROM product_new_drops_images nd
     JOIN product_images pi ON pi.id = nd.image_id AND pi.product_id = nd.product_id
     WHERE nd.product_id IN (${placeholders})`,
  ).bind(...productIds).all<ProductImageRow>();
  return new Map((results ?? []).map((image) => [image.product_id, image]));
}

/**
 * Card image alt text for a bounded product list, in one query. The card
 * shows the denormalized `products.image_key`, so the alt must come from the
 * gallery row for that same key — not merely the first gallery row, whose
 * photo the card may not be showing. Empty/whitespace alts are skipped (a
 * later duplicate row for the same key with real alt still counts); products
 * with no matching row or no authored alt are absent from the map, and the
 * caller falls back to the product name.
 */
export async function listCardImageAlts(
  db: D1Database,
  productIds: number[],
): Promise<Map<number, string>> {
  if (productIds.length === 0) return new Map();
  const placeholders = productIds.map(() => '?').join(', ');
  const { results } = await db.prepare(
    `SELECT pi.product_id, pi.alt FROM products p
     JOIN product_images pi ON pi.product_id = p.id AND pi.image_key = p.image_key
     WHERE p.id IN (${placeholders}) AND pi.alt IS NOT NULL AND TRIM(pi.alt) <> ''
     ORDER BY pi.position, pi.id`,
  ).bind(...productIds).all<{ product_id: number; alt: string }>();
  const alts = new Map<number, string>();
  for (const row of results ?? []) {
    if (!alts.has(row.product_id)) alts.set(row.product_id, row.alt.trim());
  }
  return alts;
}

/** Only an image still belonging to this product may be selected. */
export async function setNewDropsImage(db: D1Database, productId: number, imageId: number): Promise<boolean> {
  const row = await db.prepare(
    `INSERT INTO product_new_drops_images (product_id, image_id)
     SELECT product_id, id FROM product_images WHERE product_id = ?1 AND id = ?2
     ON CONFLICT(product_id) DO UPDATE SET image_id = excluded.image_id
     RETURNING image_id`,
  ).bind(productId, imageId).first<{ image_id: number }>();
  return row !== null;
}

export async function clearNewDropsImage(db: D1Database, productId: number): Promise<void> {
  await db.prepare('DELETE FROM product_new_drops_images WHERE product_id = ?').bind(productId).run();
}

/** Append an image to a product's gallery (next position). */
export async function addProductImage(
  db: D1Database,
  productId: number,
  imageKey: string,
): Promise<void> {
  const row = await db
    .prepare('SELECT COALESCE(MAX(position), -1) AS m FROM product_images WHERE product_id = ?')
    .bind(productId)
    .first<{ m: number }>();
  await withPublicId('productImage', (publicId) =>
    db
      .prepare('INSERT INTO product_images (product_id, image_key, position, public_id) VALUES (?, ?, ?, ?)')
      .bind(productId, imageKey, (row?.m ?? -1) + 1, publicId)
      .run(),
  );
}

export async function getProductImage(
  db: D1Database,
  imageId: number,
): Promise<ProductImageRow | null> {
  return db.prepare('SELECT * FROM product_images WHERE id = ?').bind(imageId).first<ProductImageRow>();
}

export async function deleteProductImageRow(db: D1Database, imageId: number): Promise<void> {
  await db.prepare('DELETE FROM product_images WHERE id = ?').bind(imageId).run();
}

/** Set an image's alt text (empty string → null). */
export async function setProductImageAlt(
  db: D1Database,
  imageId: number,
  alt: string,
): Promise<void> {
  await db
    .prepare('UPDATE product_images SET alt = ? WHERE id = ?')
    .bind(alt.trim() || null, imageId)
    .run();
}

/** Swap an image's position with its neighbor (no-op at the list boundary). */
export async function moveProductImage(
  db: D1Database,
  imageId: number,
  direction: 'up' | 'down',
): Promise<void> {
  const img = await getProductImage(db, imageId);
  if (!img) return;
  const neighbor =
    direction === 'up'
      ? await db
          .prepare(
            'SELECT * FROM product_images WHERE product_id = ? AND position < ? ORDER BY position DESC LIMIT 1',
          )
          .bind(img.product_id, img.position)
          .first<ProductImageRow>()
      : await db
          .prepare(
            'SELECT * FROM product_images WHERE product_id = ? AND position > ? ORDER BY position ASC LIMIT 1',
          )
          .bind(img.product_id, img.position)
          .first<ProductImageRow>();
  if (!neighbor) return; // already at the top/bottom
  await db.batch([
    db.prepare('UPDATE product_images SET position = ? WHERE id = ?').bind(neighbor.position, img.id),
    db.prepare('UPDATE product_images SET position = ? WHERE id = ?').bind(img.position, neighbor.id),
  ]);
}

/** Set positions to match the given id order (ids not on this product are ignored). */
export async function reorderProductImages(
  db: D1Database,
  productId: number,
  orderedIds: number[],
): Promise<void> {
  const existing = await listProductImages(db, productId);
  const valid = new Set(existing.map((i) => i.id));
  const ids = orderedIds.filter((id) => valid.has(id));
  if (ids.length === 0) return;
  await db.batch(
    ids.map((id, idx) =>
      db
        .prepare('UPDATE product_images SET position = ? WHERE id = ? AND product_id = ?')
        .bind(idx, id, productId),
    ),
  );
}

/** Set a product's primary image key (the denormalized thumbnail). */
export async function setPrimaryImage(
  db: D1Database,
  productId: number,
  imageKey: string | null,
): Promise<void> {
  await db.prepare('UPDATE products SET image_key = ? WHERE id = ?').bind(imageKey, productId).run();
}

/**
 * Keep `products.image_key` in sync with the gallery: the PRIMARY is always the
 * first photo (lowest position among photos). Call after any gallery mutation.
 */
export async function syncPrimaryImage(db: D1Database, productId: number): Promise<void> {
  const imgs = await listProductImages(db, productId);
  await setPrimaryImage(db, productId, imgs.find((image) => !isProductVideoKey(image.image_key))?.image_key ?? null);
}

/** Move an image to the front of the gallery (→ becomes the primary). */
export async function makeImagePrimary(
  db: D1Database,
  productId: number,
  imageId: number,
): Promise<void> {
  const imgs = await listProductImages(db, productId);
  const newOrder = [imageId, ...imgs.map((i) => i.id).filter((iid) => iid !== imageId)];
  await reorderProductImages(db, productId, newOrder);
  await syncPrimaryImage(db, productId);
}

/** Product by its prefixed public ID (boundary resolution; null if missing). */
export async function getProductByPublicId(db: D1Database, publicId: string): Promise<Product | null> {
  return db.prepare('SELECT * FROM products WHERE public_id = ?').bind(publicId).first<Product>();
}

/** Single product by public slug, or null if missing. */
export async function getProductBySlug(db: D1Database, slug: string): Promise<Product | null> {
  return db.prepare('SELECT * FROM products WHERE slug = ?').bind(slug).first<Product>();
}

/** Active products for a list of slugs (the add-on bar's blessing services). */
export async function getProductsBySlugs(db: D1Database, slugs: readonly string[]): Promise<Product[]> {
  if (slugs.length === 0) return [];
  const placeholders = slugs.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM products WHERE slug IN (${placeholders}) AND active = 1`)
    .bind(...slugs)
    .all<Product>();
  return results ?? [];
}

/** Insert a product and return its new id (needed for category links). */
export async function createProduct(db: D1Database, p: ProductInput): Promise<number> {
  return withPublicId('product', async (publicId) => {
    const row = await db
      .prepare(
        `INSERT INTO products (name, slug, description, short_description, tags, specs_json, design_story, price_cents, currency, image_key, stock, active, weight_grams, requires_shipping, public_id, name_zh)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING id`,
      )
      .bind(p.name, p.slug, p.description, p.short_description, p.tags, p.specs_json, p.design_story, p.price_cents, p.currency, p.image_key, p.stock, p.active, p.weight_grams, p.requires_shipping, publicId, p.name_zh ?? null)
      .first<{ id: number }>();
    return row!.id;
  });
}

export async function updateProduct(db: D1Database, id: number, p: ProductInput): Promise<void> {
  await db
    .prepare(
      `UPDATE products
         SET name = ?, slug = ?, description = ?, short_description = ?, tags = ?, specs_json = ?, design_story = ?,
             price_cents = ?, currency = ?, image_key = ?, stock = ?, active = ?,
             weight_grams = ?, requires_shipping = ?, name_zh = ?
       WHERE id = ?`,
    )
    .bind(p.name, p.slug, p.description, p.short_description, p.tags, p.specs_json, p.design_story, p.price_cents, p.currency, p.image_key, p.stock, p.active, p.weight_grams, p.requires_shipping, p.name_zh ?? null, id)
    .run();
}

/** Attach/replace a private deliverable. Old object keys are intentionally retained. */
export async function setProductFile(
  db: D1Database,
  id: number,
  file: { key: string; name: string; mime: string; size: number } | null,
): Promise<void> {
  await db
    .prepare(
      `UPDATE products SET file_key = ?, file_name = ?, file_mime = ?, file_size_bytes = ?
        WHERE id = ?`,
    )
    .bind(file?.key ?? null, file?.name ?? null, file?.mime ?? null, file?.size ?? null, id)
    .run();
}

export async function deleteProduct(db: D1Database, id: number): Promise<void> {
  // FKs aren't enforced on D1, so every product-owned row must go explicitly
  // or it orphans: variants/styles, extras, metafields, and slug aliases
  // (a leftover alias would 301 shoppers to a deleted product). Order rows
  // are history and deliberately kept — they snapshot name/price.
  await db.batch([
    db.prepare('DELETE FROM product_categories WHERE product_id = ?').bind(id),
    db.prepare('DELETE FROM product_variants WHERE product_id = ?').bind(id),
    db.prepare('DELETE FROM product_extras WHERE product_id = ?').bind(id),
    db
      .prepare("DELETE FROM product_metafields WHERE resource_kind = 'product' AND resource_id = ?")
      .bind(id),
    db
      .prepare("DELETE FROM url_aliases WHERE resource_kind = 'product' AND resource_id = ?")
      .bind(id),
    db.prepare('DELETE FROM product_images WHERE product_id = ?').bind(id),
    db.prepare('DELETE FROM products WHERE id = ?').bind(id),
  ]);
  // Assignment tables from later migrations: best-effort so a database that
  // has not applied them yet can still delete products. Style-image links
  // reference variant/image rows deleted above.
  const optional = [
    'DELETE FROM product_style_images WHERE style_id NOT IN (SELECT id FROM product_variants) OR image_id NOT IN (SELECT id FROM product_images)',
    'DELETE FROM product_faq_assignments WHERE product_id = ?',
    'DELETE FROM product_story_block_assignments WHERE product_id = ?',
    'DELETE FROM product_new_drops_images WHERE product_id = ?',
  ];
  for (const sql of optional) {
    try {
      const stmt = db.prepare(sql);
      await (sql.includes('?') ? stmt.bind(id) : stmt).run();
    } catch {
      // Table not migrated yet — nothing to orphan there.
    }
  }
}

/** One-click visibility toggle from the admin list (no other fields touched). */
export async function setProductActive(db: D1Database, id: number, active: boolean): Promise<void> {
  await db.prepare('UPDATE products SET active = ? WHERE id = ?').bind(active ? 1 : 0, id).run();
}

/**
 * Duplicate a product as an inactive draft. Copies scalar fields, category
 * links, gallery rows (same image_key — associations only, originals are
 * never touched), variants/styles (image refs remapped to the copied
 * gallery), style-image links, extras, and the NEW DROPS pick. Deliberately
 * NOT copied: the digital deliverable file (private object), related_ids
 * (recomputed), and home-selection/menu references. Stock and SKUs copy
 * as-is; the draft stays inactive until the merchant reviews it.
 */
export async function duplicateProduct(
  db: D1Database,
  source: Product,
  slug: string,
): Promise<{ id: number; publicId: string }> {
  const publicId = generatePublicId('product');
  const row = await db
    .prepare(
      `INSERT INTO products (name, name_zh, slug, description, short_description, tags, specs_json,
         design_story, price_cents, compare_at_cents, currency, image_key, stock, active,
         variant_label, weight_grams, requires_shipping, public_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
       RETURNING id`,
    )
    .bind(
      `${source.name} (Copy)`,
      source.name_zh ? `${source.name_zh}（副本）` : null,
      slug, source.description, source.short_description, source.tags, source.specs_json,
      source.design_story, source.price_cents, source.compare_at_cents ?? null, source.currency,
      source.image_key, source.stock, source.variant_label, source.weight_grams,
      source.requires_shipping, publicId,
    )
    .first<{ id: number }>();
  const newId = row!.id;
  try {
    await db.prepare(
      'INSERT INTO product_categories (product_id, category_id) SELECT ?, category_id FROM product_categories WHERE product_id = ?',
    ).bind(newId, source.id).run();
    const imageMap = new Map<number, number>();
    for (const img of await listProductImages(db, source.id)) {
      const inserted = await db
        .prepare('INSERT INTO product_images (product_id, image_key, position, alt, public_id) VALUES (?, ?, ?, ?, ?) RETURNING id')
        .bind(newId, img.image_key, img.position, img.alt, generatePublicId('productImage'))
        .first<{ id: number }>();
      imageMap.set(img.id, inserted!.id);
    }
    const { results: variants } = await db
      .prepare('SELECT * FROM product_variants WHERE product_id = ? ORDER BY position, id')
      .bind(source.id)
      .all<Record<string, unknown>>();
    const variantMap = new Map<number, number>();
    for (const v of variants ?? []) {
      const inserted = await db
        .prepare(
          `INSERT INTO product_variants (product_id, label, price_cents, stock, sku, position, active,
             image_id, weight_grams, public_id, compare_at_cents, cost_cents, barcode, size_kind,
             stock_shared, is_style, short_description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        )
        .bind(
          newId, v.label, v.price_cents, v.stock, v.sku, v.position, v.active,
          typeof v.image_id === 'number' ? (imageMap.get(v.image_id) ?? null) : null,
          v.weight_grams, generatePublicId('variant'), v.compare_at_cents, v.cost_cents,
          v.barcode, v.size_kind ?? 0, v.stock_shared ?? 0, v.is_style ?? 0, v.short_description ?? null,
        )
        .first<{ id: number }>();
      variantMap.set(v.id as number, inserted!.id);
    }
    const { results: styleImages } = await db
      .prepare(
        `SELECT si.style_id, si.image_id FROM product_style_images si
         JOIN product_variants v ON v.id = si.style_id WHERE v.product_id = ?`,
      )
      .bind(source.id)
      .all<{ style_id: number; image_id: number }>();
    for (const link of styleImages ?? []) {
      const styleId = variantMap.get(link.style_id);
      const imageId = imageMap.get(link.image_id);
      if (styleId && imageId) {
        await db.prepare('INSERT OR IGNORE INTO product_style_images (style_id, image_id) VALUES (?, ?)')
          .bind(styleId, imageId).run();
      }
    }
    const { results: extras } = await db
      .prepare('SELECT * FROM product_extras WHERE product_id = ? ORDER BY position, id')
      .bind(source.id)
      .all<Record<string, unknown>>();
    for (const e of extras ?? []) {
      await db
        .prepare('INSERT INTO product_extras (product_id, label, price_delta_cents, position, active, public_id) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(newId, e.label, e.price_delta_cents, e.position, e.active, generatePublicId('extra'))
        .run();
    }
    const drops = await db
      .prepare('SELECT image_id FROM product_new_drops_images WHERE product_id = ?')
      .bind(source.id)
      .first<{ image_id: number }>();
    if (drops && imageMap.has(drops.image_id)) {
      await db.prepare('INSERT INTO product_new_drops_images (product_id, image_id) VALUES (?, ?)')
        .bind(newId, imageMap.get(drops.image_id)).run();
    }
  } catch (err) {
    await deleteProduct(db, newId).catch(() => {});
    throw err;
  }
  return { id: newId, publicId };
}
