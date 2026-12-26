import type { D1Database } from '@cloudflare/workers-types';
import type { Product, ProductImageRow } from '../products/db';
import type { ProductVariant, ProductExtra } from '../products/variants';
import type { Category } from '../categories/db';
import { styleImages, type StyleImage } from '../products/styles';

/**
 * Shopify-migration data access.
 *
 * All readers return PLAIN, serialisable snapshots (no D1 handles, no
 * binding-dependent values) so the mapping + check layers stay pure and
 * unit-testable: the mapping functions receive these rows and emit the
 * Shopify file formats. Keyset pagination (`…AfterId`) keeps a large export
 * from holding more than one page in memory at a time.
 */

export interface ProductSnapshot extends Product {
  vendor: string | null;
  product_type: string | null;
  tags: string | null;
  barcode: string | null;
  compare_at_cents: number | null;
  cost_cents: number | null;
  seo_title: string | null;
  seo_description: string | null;
  variants: ProductVariant[];
  extras: ProductExtra[];
  images: ProductImageRow[];
  categories: Category[];
  styleImages?: StyleImage[];
}

export interface VariantRow {
  id: number;
  product_id: number;
  label: string;
  price_cents: number;
  stock: number;
  sku: string | null;
  active: number;
  weight_grams: number | null;
  compare_at_cents: number | null;
  cost_cents: number | null;
  barcode: string | null;
  position: number;
}

export interface CustomerRow {
  id: number;
  public_id: string | null;
  email: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  country_code: string | null;
  province_code: string | null;
  city: string | null;
  address1: string | null;
  address2: string | null;
  zip: string | null;
  company: string | null;
  tags: string | null;
  note: string | null;
  accepts_email_marketing: string | null;
  email_marketing_opted_at: string | null;
  accepts_sms_marketing: string | null;
  sms_marketing_opted_at: string | null;
  created_at: string;
  updated_at: string;
  /** Export-only aggregates (from the customer's orders); NULL when the
   *  customer has no orders. Carried in customers.csv but not re-imported. */
  total_orders?: number | null;
  total_spent_cents?: number | null;
  currency?: string | null;
}

export interface UrlAliasRow {
  id: number;
  resource_kind: string;
  resource_id: number | null;
  old_url: string;
  new_url: string;
  created_at: string;
}

export interface ExportJobRow {
  id: number;
  public_id: string;
  actor: string;
  parts: string;
  status: string;
  file_count: number | null;
  zip_key: string | null;
  zip_bytes: number | null;
  zip_sha256: string | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

// `p.*` already includes the Shopify columns migration 0040 adds; listing them
// again would put the same name in the row object twice.
const PRODUCT_SELECT = 'SELECT p.* FROM products p';

/**
 * D1 rejects a statement with more than 100 bound parameters, so an IN
 * lookup over a page of product ids has to be chunked (headroom under the
 * hard limit, matching features/media's own 90-param rule).
 */
const MAX_BOUND_PARAMS = 90;

async function fetchInChunks<T, R>(
  db: D1Database,
  buildSql: (placeholders: string) => string,
  ids: number[],
  mapRow: (r: T) => R,
): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < ids.length; i += MAX_BOUND_PARAMS) {
    const chunk = ids.slice(i, i + MAX_BOUND_PARAMS);
    const placeholders = chunk.map(() => '?').join(',');
    const { results } = await db.prepare(buildSql(placeholders)).bind(...chunk).all<T>();
    for (const r of results ?? []) out.push(mapRow(r));
  }
  return out;
}

/** One keyset page of products with everything the product CSV needs. */
export async function listProductSnapshots(
  db: D1Database,
  afterId: number,
  limit: number,
): Promise<ProductSnapshot[]> {
  const { results } = await db
    .prepare(`${PRODUCT_SELECT} WHERE p.id > ? ORDER BY p.id ASC LIMIT ?`)
    .bind(afterId, limit)
    .all<Omit<ProductSnapshot, 'variants' | 'extras' | 'images' | 'categories'>>();
  if (!results || results.length === 0) return [];

  const ids = results.map((p) => p.id);

  const [variants, extras, images, categories] = await Promise.all([
    fetchInChunks(
      db,
      (ph) =>
        `SELECT id, public_id, product_id, label, price_cents, stock, sku, active,
                weight_grams, compare_at_cents, cost_cents, barcode, position,
                is_style, size_kind, short_description
           FROM product_variants WHERE product_id IN (${ph}) ORDER BY position, id`,
      ids,
      (r) => r as unknown as ProductVariant,
    ),
    fetchInChunks(
      db,
      (ph) =>
        `SELECT id, product_id, label, price_delta_cents, position, active
           FROM product_extras WHERE product_id IN (${ph}) ORDER BY position, id`,
      ids,
      (r) => r as unknown as ProductExtra,
    ),
    fetchInChunks(
      db,
      (ph) =>
        `SELECT id, product_id, image_key, position, alt, public_id
           FROM product_images WHERE product_id IN (${ph}) AND image_key NOT LIKE 'media/%.mp4' ORDER BY position, id`,
      ids,
      (r) => r as unknown as ProductImageRow,
    ),
    fetchInChunks(
      db,
      (ph) =>
        `SELECT c.id, c.name, c.slug, c.parent_id, c.public_id, c.created_at, pc.product_id
           FROM product_categories pc
           JOIN categories c ON c.id = pc.category_id
          WHERE pc.product_id IN (${ph})`,
      ids,
      (r) => r as unknown as Category & { product_id: number },
    ),
  ]);

  const byProduct = <T extends { product_id: number }>(rows: T[]) => {
    const map = new Map<number, T[]>();
    for (const r of rows) {
      const list = map.get(r.product_id);
      if (list) list.push(r);
      else map.set(r.product_id, [r]);
    }
    return map;
  };
  const variantMap = byProduct(variants);
  const extraMap = byProduct(extras);
  const imageMap = byProduct(images);
  const styleProducts = new Map(variants.filter((row) => row.is_style === 1).map((row) => [row.id, row.product_id]));
  const styleLinks = byProduct((await styleImages(db, [...styleProducts.keys()])).map((link) => ({
    ...link, product_id: styleProducts.get(link.style_id)!,
  })));

  return results.map((p) => ({
    ...p,
    variants: variantMap.get(p.id) ?? [],
    extras: extraMap.get(p.id) ?? [],
    images: imageMap.get(p.id) ?? [],
    styleImages: styleLinks.get(p.id) ?? [],
    categories: byProduct(categories as unknown as Array<Category & { product_id: number }>)
      .get(p.id)
      ?.map(({ product_id: _pid, ...cat }) => cat as Category) ?? [],
  }));
}

/** Total product count (all products, active and inactive — the export
 *  includes every record so the backup stays complete). */
export async function countAllProductRows(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM products').first<{ n: number }>();
  return row?.n ?? 0;
}

/** One keyset page of customers, ordered by id, with the order aggregates the
 *  customer CSV's export-only columns need. */
export async function listCustomersAfterId(
  db: D1Database,
  afterId: number,
  limit: number,
): Promise<CustomerRow[]> {
  const { results } = await db
    .prepare(
      `SELECT c.*,
              (SELECT COUNT(*) FROM orders o
                WHERE o.email = c.email AND o.status = 'paid') AS total_orders,
              (SELECT COALESCE(SUM(o.amount_total_cents - o.refunded_cents), 0)
                 FROM orders o WHERE o.email = c.email AND o.status = 'paid') AS total_spent_cents
         FROM customers c
        WHERE c.id > ?
        ORDER BY c.id ASC
        LIMIT ?`,
    )
    .bind(afterId, limit)
    .all<CustomerRow & { total_orders: number | null; total_spent_cents: number | null }>();
  return results ?? [];
}

export async function countCustomerRows(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM customers').first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Distinct order emails that have NO customer row yet — the migration Center
 * uses this to warn that N customers exist only as order rows and will be
 * carried in orders.jsonl rather than customers.csv.
 */
export async function countUnregisteredOrderEmails(db: D1Database): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(DISTINCT o.email) AS n
         FROM orders o
        WHERE o.email IS NOT NULL AND o.email != ''
          AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.email = o.email)`,
    )
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** A keyset page of orders with their items and refund totals. */
export interface OrderSnapshot {
  id: number;
  public_id: string | null;
  email: string | null;
  amount_total_cents: number;
  shipping_cents: number;
  shipping_label: string | null;
  shipping_weight_grams: number | null;
  delivery_method: string | null;
  discount_cents: number;
  tax_cents: number;
  currency: string;
  status: string;
  payment_method: string | null;
  provider_payment_id: string | null;
  refunded_cents: number;
  fulfillment_status: string;
  tracking_carrier: string | null;
  tracking_number: string | null;
  fulfilled_at: string | null;
  ship_address: string | null;
  created_at: string;
  /** The order-level note from checkout_notes (0043); null when none was given. */
  note: string | null;
  items: Array<{
    name: string;
    price_cents: number;
    quantity: number;
    sku: string | null;
    variant_id: number | null;
    size_variant_id?: number | null;
    style_id?: number;
    product_id: number | null;
    /** The buyer's note for THIS line (0046); null when none was given. */
    note: string | null;
  }>;
  refunds: Array<{ amount_cents: number; status: string; reason: string | null; created_at: string }>;
}

export async function listOrderSnapshots(
  db: D1Database,
  afterId: number,
  limit: number,
): Promise<OrderSnapshot[]> {
  const { results } = await db
    .prepare(
      `SELECT o.id, o.public_id, o.email, o.amount_total_cents, o.shipping_cents,
              o.shipping_label, o.shipping_weight_grams, o.delivery_method,
              o.discount_cents, o.tax_cents, o.currency, o.status, o.payment_method,
              o.provider_payment_id, o.refunded_cents, o.fulfillment_status,
              o.tracking_carrier, o.tracking_number, o.fulfilled_at,
              o.ship_address, o.created_at, cn.note
         FROM orders o
         LEFT JOIN checkout_notes cn ON cn.order_public_id = o.public_id
        WHERE o.id > ?
        ORDER BY o.id ASC LIMIT ?`,
    )
    .bind(afterId, limit)
    .all<Omit<OrderSnapshot, 'items' | 'refunds'>>();
  if (!results || results.length === 0) return [];

  const ids = results.map((o) => o.id);

  type ItemRow = OrderSnapshot['items'][number] & { order_id: number; is_style: number | null };
  interface RefundRow { order_id: number; amount_cents: number; status: string; reason: string | null; created_at: string }

  const [itemRows, refundRows] = await Promise.all([
    fetchInChunks(db, (ph) =>
      `SELECT oi.order_id, oi.name, oi.price_cents, oi.quantity, oi.variant_id, oi.product_id,
              oi.note, v.sku, v.is_style, oi.size_variant_id
         FROM order_items oi
         LEFT JOIN product_variants v ON v.id = oi.variant_id
        WHERE oi.order_id IN (${ph})`,
      ids,
      (r) => r as ItemRow,
    ),
    fetchInChunks(db, (ph) =>
      `SELECT r.order_id, r.amount_cents, r.status, r.reason, r.created_at
         FROM refunds r
        WHERE r.order_id IN (${ph}) AND r.status = 'succeeded'
        ORDER BY r.created_at ASC`,
      ids,
      (r) => r as RefundRow,
    ),
  ]);

  const itemsByOrder = new Map<number, OrderSnapshot['items']>();
  for (const r of itemRows) {
    const list = itemsByOrder.get(r.order_id) ?? [];
    list.push({
      name: r.name,
      price_cents: r.price_cents,
      quantity: r.quantity,
      sku: r.sku,
      variant_id: r.variant_id,
      ...(r.is_style === 1 && r.variant_id !== null
        ? { style_id: r.variant_id, size_variant_id: r.size_variant_id ?? null } : {}),
      product_id: r.product_id,
      note: r.note,
    });
    itemsByOrder.set(r.order_id, list);
  }
  const refundsByOrder = new Map<number, OrderSnapshot['refunds']>();
  for (const r of refundRows) {
    const { order_id, ...rest } = r;
    const list = refundsByOrder.get(order_id) ?? [];
    list.push(rest);
    refundsByOrder.set(order_id, list);
  }

  return results.map((o) => ({
    ...o,
    items: itemsByOrder.get(o.id) ?? [],
    refunds: refundsByOrder.get(o.id) ?? [],
  }));
}

export async function countOrderRows(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM orders').first<{ n: number }>();
  return row?.n ?? 0;
}

/** All URL aliases (the redirect export source). */
export async function listUrlAliases(db: D1Database): Promise<UrlAliasRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM url_aliases ORDER BY id ASC')
    .all<UrlAliasRow>();
  return results ?? [];
}

export async function countUrlAliases(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM url_aliases').first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Record a slug/URL change so the export can 301 the old path. Additive and
 * fire-and-forget: a missing row must never break the mutation that caused it.
 */
export async function recordUrlAlias(
  db: D1Database,
  alias: Omit<UrlAliasRow, 'id' | 'created_at'>,
): Promise<void> {
  if (!alias.old_url || alias.old_url === alias.new_url) return;
  await db
    .prepare(
      `INSERT OR IGNORE INTO url_aliases (resource_kind, resource_id, old_url, new_url)
       VALUES (?, ?, ?, ?)`,
    )
    .bind(alias.resource_kind, alias.resource_id, alias.old_url, alias.new_url)
    .run();
}

/** Product metafield rows for the metafields.json export. */
export interface MetafieldRow {
  resource_kind: string;
  resource_id: number;
  namespace: string;
  key: string;
  value_json: string;
}

export async function listMetafields(db: D1Database): Promise<MetafieldRow[]> {
  const { results } = await db
    .prepare('SELECT resource_kind, resource_id, namespace, key, value_json FROM product_metafields')
    .all<MetafieldRow>();
  return results ?? [];
}

// ── Export jobs (audit trail) ─────────────────────────────────────────────

export async function createExportJob(
  db: D1Database,
  job: { public_id: string; actor: string; parts: string },
): Promise<number> {
  const row = await db
    .prepare(
      `INSERT INTO shopify_export_jobs (public_id, actor, parts) VALUES (?, ?, ?) RETURNING id`,
    )
    .bind(job.public_id, job.actor, job.parts)
    .first<{ id: number }>();
  return row!.id;
}

export async function finishExportJob(
  db: D1Database,
  jobId: number,
  result: {
    status: 'done' | 'failed';
    fileCount?: number;
    zipKey?: string | null;
    zipBytes?: number | null;
    zipSha256?: string | null;
    error?: string | null;
  },
): Promise<void> {
  await db
    .prepare(
      `UPDATE shopify_export_jobs
          SET status = ?, file_count = ?, zip_key = ?, zip_bytes = ?, zip_sha256 = ?,
              error = ?, finished_at = datetime('now')
        WHERE id = ?`,
    )
    .bind(
      result.status,
      result.fileCount ?? null,
      result.zipKey ?? null,
      result.zipBytes ?? null,
      result.zipSha256 ?? null,
      result.error ?? null,
      jobId,
    )
    .run();
}

/** One export job by its public id (the download route's token payload). */
export async function getExportJobByPublicId(
  db: D1Database,
  publicId: string,
): Promise<ExportJobRow | null> {
  return db
    .prepare('SELECT * FROM shopify_export_jobs WHERE public_id = ?')
    .bind(publicId)
    .first<ExportJobRow>();
}

/** Recent export jobs for the admin UI (newest first). */
export async function listExportJobs(db: D1Database, limit = 20): Promise<ExportJobRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM shopify_export_jobs ORDER BY started_at DESC, id DESC LIMIT ?')
    .bind(limit)
    .all<ExportJobRow>();
  return results ?? [];
}

/** Jobs whose ZIP has existed for more than `maxAgeDays` (cleanup sweep).
 *  A cleaned row has status 'cleaned' and is therefore excluded, so the
 *  sweep is naturally idempotent. */
export async function listExpiredExportJobs(
  db: D1Database,
  maxAgeDays: number,
): Promise<ExportJobRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM shopify_export_jobs
      WHERE status = 'done' AND zip_key IS NOT NULL
        AND started_at < datetime('now', ?)`,
    )
    .bind(`-${maxAgeDays} days`)
    .all<ExportJobRow>();
  return results ?? [];
}
