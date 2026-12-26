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
