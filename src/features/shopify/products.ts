import { PRODUCT_CSV_HEADERS, PRODUCT_CSV_UNGUARDED_INDICES } from './types';
import { encodeCsvDocument } from './csv';
import { toMajorUnits, currencyDecimals } from '../../money';
import { parseSpecsJson } from '../products/form';
import type { MetafieldRow, ProductSnapshot } from './db';

/**
 * minshop product snapshot → Shopify official product CSV.
 *
 * The CSV is the EXACT 61-column template Shopify's own import expects
 * (product_template.csv, see types.ts). Layout rules from the official doc:
 *
 * - Product-level fields (Title, Description, Vendor, Tags, SEO …) appear
 *   ONLY on the first row of a product.
 * - Variant-level fields (SKU, Price, Stock, Option values) appear on every
 *   row; `URL handle` repeats on each row so the import knows the product.
 * - Additional product images get their OWN extra rows: same `URL handle`,
 *   empty Title/SKU, only the image columns filled (official "Adding
 *   multiple product images" layout).
 *
 * Prices are converted to the product's currency in MAJOR units — the format
 * Shopify's import parses (no symbol, no minor-unit integers).
 */

export interface ProductExportContext {
  /** Absolute base for image URLs (IMAGE_BASE_URL or the store origin). */
  imageBaseUrl: string;
  /** Default vendor when a product has none set. */
  storeName: string;
}

export function styledExportVariants(p: ProductSnapshot) {
  const styles = p.variants.filter((v) => v.is_style === 1);
  if (!styles.length) return null;
  const sizes = p.variants.filter((v) => v.is_style !== 1 && v.active === 1);
  return styles.flatMap((v) => (sizes.length ? sizes : [null]).map((size) => ({
    v, size,
    sku: size ? `style-${v.id}-size-${size.id}` : v.sku || `style-${v.id}`,
    // Shopify tracks each combination independently. Keep the real shared
    // quantity in the Style metadata and import the combinations as a draft.
    stock: !size && v.active === 1 ? v.stock : 0,
  })));
}

/** Empty row pre-filled to the template's width, so column indices never shift. */
function emptyRow(): string[] {
  return PRODUCT_CSV_HEADERS.map(() => '');
}

/** Set one cell by header name (index lookup, throws on a typo'd header). */
function setCell(row: string[], header: string, value: string): void {
  const i = (PRODUCT_CSV_HEADERS as readonly string[]).indexOf(header);
  if (i < 0) throw new Error(`unknown product CSV column: ${header}`);
  row[i] = value;
}

function price(cents: number | null, currency: string): string {
  if (cents == null) return '';
  const major = toMajorUnits(cents, currency);
  return major.toFixed(currencyDecimals(currency));
}

/**
 * Plain-text product description → the HTML Shopify's `Description` column
 * expects. minshop stores the description as plain/markdown-lite text, so the
 * safe conversion is: escape → paragraph per blank-line block → soft <br>
 * within a block. No script tags can be produced by this (all escaped).
 */
function descriptionToHtml(description: string | null): string {
  if (!description) return '';
  const escaped = description
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const paragraphs = escaped
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`)
    .join('\n');
  return paragraphs;
}

/**
 * Map one product snapshot to its CSV rows.
 *
 * Always returns at least one row: a product with no variants exports the
 * `Default Title` shape Shopify uses for single-SKU products, rather than
 * disappearing from the file.
 */
export function productToCsvRows(
  p: ProductSnapshot,
  ctx: ProductExportContext,
): string[][] {
  const currency = p.currency || 'usd';
  const hasVariants = p.variants.length > 0;

  // No variants at all → one default row (Shopify's "Default Title" form).
  const styled = styledExportVariants(p);
  const variantRows = styled ?? (hasVariants ? p.variants.map((v) => ({ v, size: null, sku: v.sku ?? '', stock: v.stock }))
    : [{ v: null, size: null, sku: `prod-${p.id}`, stock: p.stock }]);
  const published = p.active && (!styled || (styled.every((row) => !row.size) && styled.some((row) => row.v.active === 1)));

  const rows: string[][] = [];

  for (let i = 0; i < variantRows.length; i++) {
    const { v, size, sku, stock } = variantRows[i];
    const row = emptyRow();
    const isFirst = i === 0;

    // ── product-level (first row only) ──────────────────────────────────
    if (isFirst) {
      setCell(row, 'Title', p.name);
      setCell(row, 'Description', descriptionToHtml(p.description));
      setCell(row, 'Vendor', p.vendor?.trim() || ctx.storeName);
      setCell(row, 'Product category', p.categories[0]?.name ?? '');
      setCell(row, 'Type', p.product_type ?? '');
      setCell(row, 'Tags', p.tags ?? '');
      setCell(row, 'Published on online store', published ? 'TRUE' : 'FALSE');
      setCell(row, 'Status', published ? 'active' : 'draft');
      setCell(row, 'Gift card', 'FALSE');
      setCell(row, 'SEO title', (p.seo_title ?? '').slice(0, 70));
      setCell(row, 'SEO description', (p.seo_description ?? '').slice(0, 320));
      // Packed dimensions live on the product (minshop stores weight only).
    }
    // The handle repeats on EVERY row so the import groups them.
    setCell(row, 'URL handle', p.slug || p.name.toLowerCase());

    // ── variant-level ───────────────────────────────────────────────────
    // A product with no variants still needs a stable SKU, because that is what
    // inventory.csv keys its row on — `prod-<id>` is the same synthetic key
    // `inventoryRows()` emits, so the stock actually lands instead of being
    // silently dropped by the importer.
    setCell(row, 'SKU', sku);
    setCell(row, 'Variant Barcodes', v?.barcode ?? p.barcode ?? '');
    // "Default Title" is Shopify's placeholder for a product that has NO
    // options. Using it on a product that does have variants would create an
    // option literally named "Default Title", so fall back to a neutral name —
    // and the readiness check reports the missing label as an error.
    setCell(row, 'Option1 name', styled ? 'Style' : hasVariants ? (p.variant_label?.trim() || 'Option') : 'Default Title');
    setCell(row, 'Option1 value', v ? v.label : '');
    if (size) {
      setCell(row, 'Option2 name', 'Size');
      setCell(row, 'Option2 value', size.label);
    }
    if (styled && v) {
      const photo = p.styleImages?.find((image) => image.style_id === v.id);
      if (photo) setCell(row, 'Variant image URL', imageFor(photo, ctx));
    }
    setCell(row, 'Price', price(v?.price_cents ?? p.price_cents, currency));
    setCell(
      row,
      'Compare-at price',
      price(v?.compare_at_cents ?? p.compare_at_cents ?? null, currency),
    );
    setCell(row, 'Cost per item', price(v?.cost_cents ?? p.cost_cents ?? null, currency));
    setCell(row, 'Charge tax', 'TRUE');
    setCell(row, 'Inventory tracker', 'shopify');
    setCell(row, 'Inventory quantity', String(stock));
    setCell(row, 'Continue selling when out of stock', 'DENY');
    const weight = v?.weight_grams ?? p.weight_grams;
    if (weight != null) {
      setCell(row, 'Weight value (grams)', String(weight));
      setCell(row, 'Weight unit for display', 'g');
    }
    setCell(row, 'Requires shipping', p.requires_shipping ? 'TRUE' : 'FALSE');
    setCell(row, 'Fulfillment service', 'manual');

    rows.push(row);
  }

  // ── image rows ────────────────────────────────────────────────────────
  // The first image rides the first row (official template layout); each
  // additional image gets its own handle-only row.
  const img = p.images;
  if (img.length > 0) {
    const firstRow = rows[0];
    setCell(firstRow, 'Product image URL', imageFor(img[0], ctx));
    setCell(firstRow, 'Image position', String(img[0].position + 1));
    setCell(firstRow, 'Image alt text', img[0].alt ?? '');
  }
  for (let i = 1; i < img.length; i++) {
    const row = emptyRow();
    setCell(row, 'URL handle', p.slug || p.name.toLowerCase());
    setCell(row, 'Product image URL', imageFor(img[i], ctx));
    setCell(row, 'Image position', String(img[i].position + 1));
    setCell(row, 'Image alt text', img[i].alt ?? '');
    rows.push(row);
  }

  return rows;
}

function imageFor(img: { image_key: string }, ctx: ProductExportContext): string {
  if (!img.image_key) return '';
  const base = ctx.imageBaseUrl.replace(/\/+$/, '');
  return base ? `${base}/${img.image_key}` : `/images/${img.image_key}`;
}

/** Encode one full page of product snapshots into the products CSV document. */
export function encodeProductsCsv(products: ProductSnapshot[], ctx: ProductExportContext): string {
  const rows: string[][] = [];
  for (const p of products) rows.push(...productToCsvRows(p, ctx));
  return encodeCsvDocument(
    PRODUCT_CSV_HEADERS.map((h) => h),
    rows,
    { unguarded: PRODUCT_CSV_UNGUARDED_INDICES },
  );
}

/**
 * Count the non-empty comma-separated tags in the `tags` column.
 *
 * Counting only: the export copies the tag string through verbatim, and the
 * 250-tag limit is enforced by the readiness check (`product.too-many-tags`),
 * which blocks a migration rather than silently dropping a merchant's tags.
 */
export function countTags(tags: string | null | undefined): number {
  if (!tags) return 0;
  return tags
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean).length;
}

/**
 * Product-page content with no native CSV column → metafields.json entries.
 *
 * The Shopify product CSV has exactly one `Description` column and one `Tags`
 * column, so the structured content authored for the product page (short
 * intro, specs, design story) cannot ride it without loss. Instead each
 * non-empty field becomes one `minshop`-namespaced metafield, applied via
 * metafieldsSet after import (same pipeline as DB-stored metafields):
 *
 *   minshop.short_description — plain text, the storefront's page intro
 *   minshop.specs             — the stored JSON array of {name, value} rows
 *   minshop.design_story      — the Markdown source of the design story
 *
 * Material tags need NO entry (they ride the CSV's `Tags` column verbatim) and
 * the long description rides `Description` — so every field exports exactly
 * once, nothing is merged into the description, and an empty field produces no
 * entry rather than an empty metafield.
 */
export function productContentMetafields(p: ProductSnapshot): MetafieldRow[] {
  const rows: MetafieldRow[] = [];
  const entry = (key: string, value_json: string): MetafieldRow => ({
    resource_kind: 'product',
    resource_id: p.id,
    namespace: 'minshop',
    key,
    value_json,
  });
  const short_description = p.short_description?.trim();
  if (short_description) rows.push(entry('short_description', JSON.stringify(short_description)));
  // Re-parse rather than trusting the stored string: a malformed value must be
  // DROPPED from the export, not migrated as garbage the target store then
  // displays. (Same tolerant rule the storefront uses.)
  if (parseSpecsJson(p.specs_json).length > 0) {
    rows.push(entry('specs', p.specs_json as string));
  }
  const design_story = p.design_story?.trim();
  if (design_story) rows.push(entry('design_story', JSON.stringify(design_story)));
  const styles = p.variants.filter((row) => row.is_style === 1);
  if (styles.length) rows.push(entry('style_options', JSON.stringify({
    stock_scope: 'style',
    styles: styles.map((style) => ({
      id: style.public_id, label: style.label, active: style.active === 1,
      position: style.position, price_cents: style.price_cents, stock: style.stock,
      short_description: style.short_description ?? null,
      images: (p.styleImages ?? []).filter((image) => image.style_id === style.id).map((image) => image.image_key),
    })),
    sizes: p.variants.filter((row) => row.is_style !== 1).map((size) => ({
      id: size.public_id, label: size.label, active: size.active === 1, size_kind: size.size_kind ?? 0,
    })),
  })));
  return rows;
}
