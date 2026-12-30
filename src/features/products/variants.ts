import type { D1Database } from '@cloudflare/workers-types';
import { isProductVideoKey } from '../media/url';
import { listProductImages } from './db';
import { toMinorUnits } from '../../money';
import { toGrams, type WeightUnit } from '../shipping/weight';
import { generatePublicId, withPublicId } from '../ids/publicId.ts';
import { BRACELET_SIZE_LABELS, isBraceletCategory, parseSizeTemplate } from './braceletSize';
import { splitProductOptions } from './options';

/** A purchasable variant (the SKU/inventory unit). A product has 0 or N. */
export interface ProductVariant {
  id: number;
  public_id: string | null;
  product_id: number;
  label: string;
  price_cents: number;
  stock: number;
  sku: string | null;
  position: number;
  active: number;
  image_id: number | null; // → product_images.id; NULL = use the gallery primary
  /** 0 ordinary, 1 bracelet range, 2 custom wrist measurement. */
  size_kind?: number;
  /** 1 = this option draws inventory from the product rather than its own row. */
  stock_shared?: number;
  /** Overrides the product's weight in grams; NULL inherits it. An explicit 0 is a
   *  known weight, so this is `?? product.weight_grams`, never `|| `. */
  weight_grams: number | null;
  /** Same NULL-inherits rule for the Shopify-compatible trio (migration 0040):
   *  a variant's own compare-at price, cost basis, and barcode override the
   *  product-level value when set. Read by the Shopify export only; the
   *  storefront keeps using the variant price. */
  compare_at_cents: number | null;
  cost_cents: number | null;
  barcode: string | null;
  is_style?: number;
  short_description?: string | null;
}

/** A checkbox add-on: a price delta on top of the line, no stock of its own. */
export interface ProductExtra {
  id: number;
  public_id: string | null;
  product_id: number;
  label: string;
  price_delta_cents: number;
  position: number;
  active: number;
}

// ── Reads ────────────────────────────────────────────────────────────────────

/** Variants for a product, in display order. Active-only unless includeInactive. */
export async function listVariants(
  db: D1Database,
  productId: number,
  includeInactive = false,
): Promise<ProductVariant[]> {
  const where = includeInactive ? '' : ' AND active = 1';
  const { results } = await db
    .prepare(`SELECT * FROM product_variants WHERE product_id = ? AND is_style = 0${where} ORDER BY position, id`)
    .bind(productId)
    .all<ProductVariant>();
  return results ?? [];
}

/**
 * SKUs on this product that also appear on another variant (same product or
 * elsewhere), case/space-insensitively. SKU has no unique constraint — copies
 * and typos duplicate it silently — so saves warn instead of blocking.
 */
export async function findDuplicateSkus(db: D1Database, productId: number): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT lower(trim(sku)) AS sku FROM product_variants
        WHERE sku IS NOT NULL AND trim(sku) != ''
          AND lower(trim(sku)) IN (
            SELECT lower(trim(sku)) FROM product_variants
             WHERE product_id = ? AND sku IS NOT NULL AND trim(sku) != ''
          )
        GROUP BY lower(trim(sku)) HAVING COUNT(*) > 1
        ORDER BY sku LIMIT 20`,
    )
    .bind(productId)
    .all<{ sku: string }>();
  return (results ?? []).map((r) => r.sku);
}

export async function listProductOptions(db: D1Database, productId: number) {
  const { results } = await db.prepare(`SELECT * FROM product_variants
    WHERE product_id = ? AND (active = 1 OR is_style = 1) ORDER BY position, id`)
    .bind(productId).all<ProductVariant>();
  return splitProductOptions(results ?? []);
}

export async function optionsForProducts(db: D1Database, productIds: number[]) {
  if (!productIds.length) return new Map<number, ReturnType<typeof splitProductOptions>>();
  const { results } = await db.prepare(`SELECT * FROM product_variants
    WHERE product_id IN (SELECT value FROM json_each(?)) AND (active = 1 OR is_style = 1)
    ORDER BY position, id`).bind(JSON.stringify(productIds)).all<ProductVariant>();
  const byProduct = new Map<number, ProductVariant[]>();
  for (const row of results ?? []) {
    const existing = byProduct.get(row.product_id);
    if (existing) existing.push(row);
    else byProduct.set(row.product_id, [row]);
  }
  return new Map([...byProduct].map(([id, rows]) => [id, splitProductOptions(rows)]));
}

/** Extras for a product, in display order. Active-only unless includeInactive. */
export async function listExtras(
  db: D1Database,
  productId: number,
  includeInactive = false,
): Promise<ProductExtra[]> {
  const where = includeInactive ? '' : ' AND active = 1';
  const { results } = await db
    .prepare(`SELECT * FROM product_extras WHERE product_id = ?${where} ORDER BY position, id`)
    .bind(productId)
    .all<ProductExtra>();
  return results ?? [];
}

/** One variant by id (any product), or null. */
export async function getVariant(db: D1Database, id: number): Promise<ProductVariant | null> {
  return db.prepare('SELECT * FROM product_variants WHERE id = ?').bind(id).first<ProductVariant>();
}

/** Active variants for many ids in one cart-resolution read. */
export async function getActiveVariantsByIds(
  db: D1Database,
  ids: number[],
): Promise<ProductVariant[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const ph = unique.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM product_variants WHERE active = 1 AND id IN (${ph})`)
    .bind(...unique)
    .all<ProductVariant>();
  return results ?? [];
}

/** One extra by id (any product), or null. */
export async function getExtra(db: D1Database, id: number): Promise<ProductExtra | null> {
  return db.prepare('SELECT * FROM product_extras WHERE id = ?').bind(id).first<ProductExtra>();
}

/** Active extras for many ids in one cart-resolution read. */
export async function getActiveExtrasByIds(
  db: D1Database,
  ids: number[],
): Promise<ProductExtra[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const ph = unique.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM product_extras WHERE active = 1 AND id IN (${ph})`)
    .bind(...unique)
    .all<ProductExtra>();
  return results ?? [];
}

/** Active extras for many public IDs in one cart-resolution read (any product). */
export async function getActiveExtrasByPublicIds(
  db: D1Database,
  publicIds: string[],
): Promise<ProductExtra[]> {
  const unique = [...new Set(publicIds)];
  if (unique.length === 0) return [];
  const ph = unique.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM product_extras WHERE active = 1 AND public_id IN (${ph})`)
    .bind(...unique)
    .all<ProductExtra>();
  return results ?? [];
}

/** Extras belonging to a product, selected by prefixed public IDs. */
export async function getExtrasByPublicIds(
  db: D1Database,
  productId: number,
  publicIds: string[],
): Promise<ProductExtra[]> {
  if (publicIds.length === 0) return [];
  const ph = publicIds.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT * FROM product_extras WHERE product_id = ? AND active = 1 AND public_id IN (${ph}) ORDER BY position, id`,
    )
    .bind(productId, ...publicIds)
    .all<ProductExtra>();
  return results ?? [];
}

/** Active extras for the given ids that belong to `productId` (drops foreign/inactive). */
export async function getExtrasByIds(
  db: D1Database,
  productId: number,
  ids: number[],
): Promise<ProductExtra[]> {
  if (ids.length === 0) return [];
  const ph = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT * FROM product_extras WHERE product_id = ? AND active = 1 AND id IN (${ph}) ORDER BY position, id`,
    )
    .bind(productId, ...ids)
    .all<ProductExtra>();
  return results ?? [];
}

// ── Admin writes ─────────────────────────────────────────────────────────────

/** The variant group's display name on a product (e.g. "Size"); null = none. */
export async function setVariantLabel(
  db: D1Database,
  productId: number,
  label: string | null,
): Promise<void> {
  await db.prepare('UPDATE products SET variant_label = ? WHERE id = ?').bind(label, productId).run();
}

export async function createVariant(
  db: D1Database,
  productId: number,
  v: {
    label: string;
    price_cents: number;
    stock: number;
    sku: string | null;
    image_id?: number | null;
    position?: number;
    weight_grams?: number | null;
    size_kind?: number;
    stock_shared?: number;
  },
): Promise<void> {
  // Default position appends to the end of the list (so new rows don't jump up top).
  const position = v.position ?? (await nextPosition(db, 'product_variants', productId));
  await withPublicId('variant', (publicId) =>
    db
      .prepare(
        `INSERT INTO product_variants (product_id, label, price_cents, stock, sku, image_id, position, weight_grams, public_id, size_kind, stock_shared)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(productId, v.label, v.price_cents, v.stock, v.sku, v.image_id ?? null, position, v.weight_grams ?? null, publicId, v.size_kind ?? 0, v.stock_shared ?? 0)
      .run(),
  );
}

/** Seed only a product without variants; existing merchant choices are untouched. */
export async function seedBraceletSizes(
  db: D1Database,
  productId: number,
  categories: { name: string; slug: string; size_template?: string | null }[],
  priceCents: number,
): Promise<void> {
  const category = categories.find((item) => item.size_template || isBraceletCategory(item));
  if (!category) return;
  const defaults = category.size_template
    ? parseSizeTemplate(category.size_template)
    : BRACELET_SIZE_LABELS.map((label) => ({ label, sizeKind: label === 'Customize' ? 2 : 1 }));
  if (!defaults) throw new Error('Invalid saved size template');
  const rows = defaults.flatMap(({ label, sizeKind }, position) => [
    generatePublicId('variant'), label, position, sizeKind,
  ]);
  // One guarded INSERT is atomic: competing saves cannot duplicate sizes or
  // leave half a preset if a write fails. Existing variants are never changed.
  await db.batch([
    db.prepare(`UPDATE products SET variant_label = 'Size' WHERE id = ? AND NOT EXISTS
      (SELECT 1 FROM product_variants WHERE product_id = ? AND is_style = 0)`).bind(productId, productId),
    db.prepare(`WITH sizes(public_id, label, position, size_kind) AS (VALUES ${defaults.map(() => '(?, ?, ?, ?)').join(', ')})
      INSERT INTO product_variants (product_id, public_id, label, position, size_kind, price_cents, stock, stock_shared)
      SELECT ?, public_id, label, position, size_kind, ?, 0, 1 FROM sizes
      WHERE NOT EXISTS (SELECT 1 FROM product_variants WHERE product_id = ? AND is_style = 0)`)
      .bind(...rows, productId, priceCents, productId),
  ]);
}

export async function updateVariant(
  db: D1Database,
  id: number,
  v: {
    label: string;
    price_cents: number;
    stock: number;
    sku: string | null;
    image_id?: number | null;
    weight_grams?: number | null;
    size_kind?: number;
  },
): Promise<void> {
  await db
    .prepare(
      `UPDATE product_variants SET label = ?, price_cents = ?, stock = ?, sku = ?, image_id = ?, weight_grams = ?, size_kind = ? WHERE id = ?`,
    )
    .bind(v.label, v.price_cents, v.stock, v.sku, v.image_id ?? null, v.weight_grams ?? null, v.size_kind ?? 0, id)
    .run();
}

/** Null out any variant that referenced a now-deleted gallery image. */
export async function clearVariantImage(db: D1Database, imageId: number): Promise<void> {
  await db
    .prepare('UPDATE product_variants SET image_id = NULL WHERE image_id = ?')
    .bind(imageId)
    .run();
}

export async function deleteVariant(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM product_variants WHERE id = ?').bind(id).run();
}

export async function createExtra(
  db: D1Database,
  productId: number,
  e: { label: string; price_delta_cents: number; position?: number },
): Promise<void> {
  const position = e.position ?? (await nextPosition(db, 'product_extras', productId));
  await withPublicId('extra', (publicId) =>
    db
      .prepare(
        `INSERT INTO product_extras (product_id, label, price_delta_cents, position, public_id)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(productId, e.label, e.price_delta_cents, position, publicId)
      .run(),
  );
}

/** Next position (MAX+1) for a product's variant/extra list — keeps new rows at the end. */
async function nextPosition(
  db: D1Database,
  table: 'product_variants' | 'product_extras',
  productId: number,
): Promise<number> {
  const row = await db
    .prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM ${table} WHERE product_id = ?`)
    .bind(productId)
    .first<{ m: number }>();
  return (row?.m ?? -1) + 1;
}

export async function updateExtra(
  db: D1Database,
  id: number,
  e: { label: string; price_delta_cents: number },
): Promise<void> {
  await db
    .prepare('UPDATE product_extras SET label = ?, price_delta_cents = ? WHERE id = ?')
    .bind(e.label, e.price_delta_cents, id)
    .run();
}

export async function deleteExtra(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM product_extras WHERE id = ?').bind(id).run();
}

/**
 * Apply the whole variants + extras editor in one shot (so a single "Save changes"
 * persists everything). Reads parallel array fields posted alongside the product
 * form. Rows are matched positionally; each row always emits every field, so the
 * arrays stay aligned. Empty-`*_id` rows with a non-blank label are CREATES; rows
 * whose id appears in `*_remove` are DELETED; the rest are UPDATES.
 *
 *   variant_group_label                          → the group display name ("Size")
 *   v_id[], v_label[], v_price[], v_stock[],
 *   v_sku[], v_image[], v_weight[]               → one entry per variant row
 *   v_remove[]                                   → variant ids to delete
 *   e_id[], e_label[], e_price[]                 → one entry per extra row
 *   e_remove[]                                   → extra ids to delete
 *
 * Prices arrive in major units and are scaled to `currency`.
 */
/**
 * Reject a mistyped variant weight with nothing written. This is separate from
 * applyVariantForm so the route can run it BEFORE the product/image/category
 * writes — validating mid-way produced a half-saved edit behind an error page,
 * and under weight pricing a silently dropped weight is a mis-quoted order.
 */
export function validateVariantWeights(
  form: FormData,
  weightUnit: WeightUnit,
): string | null {
  const raws = form.getAll('v_weight').map((v) => String(v));
  for (let i = 0; i < raws.length; i++) {
    const parsed = toGrams(raws[i]!, weightUnit);
    if (parsed.status !== 'error') continue;
    const what =
      parsed.reason === 'negative'
        ? 'weight cannot be negative.'
        : parsed.reason === 'precision'
          ? `weight has too many decimal places for ${weightUnit}.`
          : parsed.reason === 'over_limit'
            ? 'weight is too heavy for parcel shipping.'
            : 'weight must be a number.';
    return `Variant ${i + 1}: ${what}`;
  }
  return null;
}

/**
 * Reject a mistyped variant/add-on price or stock with nothing written, instead
 * of silently storing 0 (a typo'd variant price became the card's lowest price).
 * Blank stays 0, matching the product price field; a non-blank value must be a
 * non-negative number (stock: a non-negative whole number). A cleared label on
 * an existing row is likewise an error rather than a silent no-op — Remove is
 * the delete path. Like validateVariantWeights, routes run this BEFORE their
 * first write so the whole edit is refused, not half-saved.
 */
export function validateVariantForm(
  form: FormData,
  tr: (en: string, zh: string) => string = (en) => en,
): string | null {
  const str = (name: string) => form.getAll(name).map((v) => String(v));
  const removed = (name: string) =>
    new Set(form.getAll(name).map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0));
  const badPrice = (raw: string | undefined) => {
    const s = String(raw ?? '').trim();
    if (!s) return false;
    const n = Number(s);
    return !Number.isFinite(n) || n < 0;
  };
  const badStock = (raw: string | undefined) => {
    const s = String(raw ?? '').trim();
    if (!s) return false;
    const n = Number(s);
    return !Number.isInteger(n) || n < 0;
  };

  const vRemove = removed('v_remove');
  const vIds = str('v_id');
  const vLabels = str('v_label');
  const vPrices = str('v_price');
  const vStocks = str('v_stock');
  for (let i = 0; i < vLabels.length; i++) {
    const id = Number(vIds[i]);
    if (Number.isInteger(id) && vRemove.has(id)) continue;
    if (!(vLabels[i] ?? '').trim()) {
      if (Number.isInteger(id) && id > 0) {
        return tr(
          `Variant ${i + 1}: label cannot be blank — use Remove to delete it.`,
          `第 ${i + 1} 个规格：名称不能为空，删除请用「移除」。`,
        );
      }
      continue; // blank new row: ignored, its other fields with it
    }
    if (badPrice(vPrices[i])) {
      return tr(
        `Variant ${i + 1}: price must be a non-negative number.`,
        `第 ${i + 1} 个规格：价格必须是非负数字。`,
      );
    }
    if (badStock(vStocks[i])) {
      return tr(
        `Variant ${i + 1}: stock must be a non-negative whole number.`,
        `第 ${i + 1} 个规格：库存必须是非负整数。`,
      );
    }
  }

  const eRemove = removed('e_remove');
  const eIds = str('e_id');
  const eLabels = str('e_label');
  const ePrices = str('e_price');
  for (let i = 0; i < eLabels.length; i++) {
    const id = Number(eIds[i]);
    if (Number.isInteger(id) && eRemove.has(id)) continue;
    if (!(eLabels[i] ?? '').trim()) {
      if (Number.isInteger(id) && id > 0) {
        return tr(
          `Add-on ${i + 1}: label cannot be blank — use Remove to delete it.`,
          `第 ${i + 1} 个附加选项：名称不能为空，删除请用「移除」。`,
        );
      }
      continue;
    }
    if (badPrice(ePrices[i])) {
      return tr(
        `Add-on ${i + 1}: price must be a non-negative number.`,
        `第 ${i + 1} 个附加选项：价格必须是非负数字。`,
      );
    }
  }
  return null;
}

export async function applyVariantForm(
  db: D1Database,
  productId: number,
  form: FormData,
  currency: string,
  weightUnit: WeightUnit = 'g',
  tr: (en: string, zh: string) => string = (en) => en,
): Promise<{ error?: string }> {
  const str = (name: string) => form.getAll(name).map((v) => String(v));
  const ids = (name: string) =>
    new Set(form.getAll(name).map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0));
  const price = (s: string) => {
    const n = Number(String(s).trim());
    return Number.isFinite(n) && n > 0 ? toMinorUnits(n, currency) : 0;
  };
  const count = (s: string) => {
    const n = Number(String(s).trim());
    return Number.isInteger(n) && n > 0 ? n : 0;
  };
  // Blank inherits the product's weight; an explicit 0 is a known weight and must
  // survive as 0 rather than collapsing back to "inherit".
  const weight = (s: string): number | null => {
    const parsed = toGrams(String(s ?? ''), weightUnit);
    return parsed.status === 'ok' ? parsed.grams : null;
  };

  // Endpoints must call validateVariantWeights/validateVariantForm BEFORE
  // their first write; this recheck only guards direct callers that skipped it.
  const invalid = validateVariantWeights(form, weightUnit) ?? validateVariantForm(form, tr);
  if (invalid) return { error: invalid };

  const { styles } = await listProductOptions(db, productId);
  const hasStyles = styles.length > 0;
  await setVariantLabel(db, productId, hasStyles ? 'Size' : String(form.get('variant_group_label') ?? '').trim() || null);

  // Only allow image links to THIS product's gallery images.
  const galleryIds = new Set((await listProductImages(db, productId)).filter((image) => !isProductVideoKey(image.image_key)).map((image) => image.id));
  const pickImage = (s: string): number | null => {
    const n = Number(String(s).trim());
    return Number.isInteger(n) && galleryIds.has(n) ? n : null;
  };

  // ── Variants ────────────────────────────────────────────────────────────────
  const vRemove = ids('v_remove');
  for (const vid of vRemove) {
    const v = await getVariant(db, vid);
    if (v && v.is_style !== 1 && v.product_id === productId) await deleteVariant(db, vid);
  }
  const vIds = str('v_id');
  const vLabels = str('v_label');
  const vPrices = str('v_price');
  const vStocks = str('v_stock');
  const vSkus = str('v_sku');
  const vImages = str('v_image');
  const vWeights = str('v_weight');
  const vSizeKinds = str('v_size_kind');
  for (let i = 0; i < vLabels.length; i++) {
    const id = Number(vIds[i]);
    const label = (vLabels[i] ?? '').trim();
    if (Number.isInteger(id) && vRemove.has(id)) continue; // already deleted
    const parsedWeight = weight(vWeights[i] ?? '');
    const fields = {
      label,
      price_cents: price(vPrices[i] ?? ''),
      stock: count(vStocks[i] ?? ''),
      sku: (vSkus[i] ?? '').trim() || null,
      image_id: pickImage(vImages[i] ?? ''),
      weight_grams: parsedWeight ?? null,
      size_kind: ['1', '2'].includes(vSizeKinds[i] ?? '') ? Number(vSizeKinds[i]) : 0,
    };
    if (Number.isInteger(id) && id > 0) {
      if (!label) continue; // a cleared label on an existing row → ignore (use Remove to delete)
      const v = await getVariant(db, id);
      if (!v || v.is_style === 1 || v.product_id !== productId) continue;
      const sizeKind = vSizeKinds[i] === undefined ? (v.size_kind ?? 0) : fields.size_kind;
      if (hasStyles) {
        await db.prepare('UPDATE product_variants SET label = ?, size_kind = ? WHERE id = ? AND is_style = 0')
          .bind(label, sizeKind, id).run();
      } else {
        await updateVariant(db, id, { ...fields, size_kind: sizeKind });
      }
    } else if (label) {
      const newFields = hasStyles ? { label, size_kind: fields.size_kind, price_cents: 0, stock: 0, sku: null } : fields;
      await createVariant(db, productId, { ...newFields, stock_shared: hasStyles || fields.size_kind ? 1 : 0 });
    }
  }

  // ── Extras ──────────────────────────────────────────────────────────────────
  const eRemove = ids('e_remove');
  for (const eid of eRemove) {
    const e = await getExtra(db, eid);
    if (e && e.product_id === productId) await deleteExtra(db, eid);
  }
  const eIds = str('e_id');
  const eLabels = str('e_label');
  const ePrices = str('e_price');
  for (let i = 0; i < eLabels.length; i++) {
    const id = Number(eIds[i]);
    const label = (eLabels[i] ?? '').trim();
    if (Number.isInteger(id) && eRemove.has(id)) continue;
    const fields = { label, price_delta_cents: price(ePrices[i] ?? '') };
    if (Number.isInteger(id) && id > 0) {
      if (!label) continue;
      const e = await getExtra(db, id);
      if (e && e.product_id === productId) await updateExtra(db, id, fields);
    } else if (label) {
      await createExtra(db, productId, fields);
    }
  }
  return {};
}

/** Decrement a variant's stock (clamped at 0) — the variant is the inventory unit. */
export async function decrementVariantStock(
  db: D1Database,
  variantId: number,
  qty: number,
): Promise<void> {
  await db
    .prepare('UPDATE product_variants SET stock = MAX(0, stock - ?) WHERE id = ?')
    .bind(qty, variantId)
    .run();
}
