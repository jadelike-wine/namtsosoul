import type { Product } from '../products/db';
import { displayMaterialTags, parseSpecsJson, type ProductSpec } from '../products/form';
import type { ProductVariant, ProductExtra } from '../products/variants';
import { productImageUrl } from '../products/image';
import { toMajorUnits } from '../../money';
import { availableStock } from '../products/stock';
import type { StyleImage, StyleSummary, VariantSummary } from '../products/styles';

/** A purchasable variant in catalog form (price in both major + minor units). */
export interface CatalogVariant {
  /** Prefixed public ID (`var_…`) — never a row ID. */
  id: string;
  label: string;
  price: { amount: number; cents: number; currency: string };
  in_stock: boolean;
  sku: string | null;
}

/** A checkbox add-on in catalog form — a price delta layered on the line. */
export interface CatalogExtra {
  /** Prefixed public ID (`xtra_…`) — never a row ID. */
  id: string;
  label: string;
  price_delta: { amount: number; cents: number; currency: string };
}

/**
 * The public, machine-readable shape of a product — what the `/api/products`
 * catalog endpoints return for agents/tools. Stable, self-describing, with
 * ABSOLUTE urls so a consumer needs no base-url knowledge. Pure (no bindings) so
 * it's unit-testable and reusable across the list + detail routes.
 *
 * `variant_label` flags products that have a variant group (so a list consumer
 * knows to fetch the detail). `variants`/`extras` are populated only on the
 * detail route — the list stays lightweight.
 *
 * Availability is exposed as `in_stock` only — NOT an exact count. A public,
 * pollable browse endpoint that returned exact quantities would leak sales
 * velocity (poll over time, watch it drop). Agents get the precise remaining
 * amount transactionally, in the checkout stock-shortfall error, not here.
 */
export interface CatalogProduct {
  /** Prefixed public ID (`prod_…`) — never a row ID. */
  id: string;
  slug: string;
  name: string;
  description: string | null;
  /** Authored short intro; null when the merchant left it blank (the page then
   *  falls back to a description excerpt). */
  short_description: string | null;
  /** Material tags as a list (empty = none). Curation markers
   *  (featured/selection/精选/new…) are internal merchandising signals,
   *  not material copy, so they are filtered out here just as on every
   *  display surface. */
  tags: string[];
  /** Ordered name/value specs (empty = none). */
  specs: ProductSpec[];
  /** Raw Markdown of the design story; null when not authored. */
  design_story: string | null;
  price: { amount: number; cents: number; currency: string };
  in_stock: boolean;
  variant_label: string | null;
  categories: string[];
  image: string;
  url: string;
  variants?: CatalogVariant[];
  style_required?: true;
  styles?: Array<Pick<CatalogVariant, 'id' | 'label' | 'price' | 'in_stock'> & {
    short_description: string | null;
    images: string[];
  }>;
  sizes?: Array<{ id: string; label: string; custom_size: boolean }>;
  extras?: CatalogExtra[];
}

const money = (cents: number, currency: string) => ({
  amount: toMajorUnits(cents, currency), // major units (e.g. 24.0)
  cents, // minor units (Stripe-style)
  currency: currency.toUpperCase(),
});

/**
 * Serialize a product (+ its category names) into the catalog shape. Pass
 * `options.variants`/`options.extras` (detail route) to embed them; when variants
 * are present they are the inventory unit, so top-level `in_stock` derives from
 * them rather than the product row.
 */
export function toCatalogProduct(
  p: Product,
  categoryNames: string[],
  origin: string,
  options?: {
    variants?: ProductVariant[];
    extras?: ProductExtra[];
    imageBaseUrl?: string;
    styles?: ProductVariant[];
    styleImages?: StyleImage[];
    styleSummary?: StyleSummary;
    /** Card-caliber price/stock summary (list route): lowest purchasable
     *  variant price + pool in_stock, from `summarizeVariants`. When present
     *  it wins over the product-row base price/stock so the catalog list can
     *  never disagree with the storefront card. The detail route omits it —
     *  embedded variants carry the per-variant truth there. */
    variantSummary?: VariantSummary;
    currency?: string;
  },
): CatalogProduct {
  const variants = options?.variants;
  const extras = options?.extras;
  const hasVariants = !!variants && variants.length > 0;
  const activeStyles = options?.styles?.filter((style) => style.active === 1);
  const styled = !!options?.styleSummary || !!options?.styles?.length;
  const currency = styled ? options?.currency ?? p.currency : p.currency;
  const stylePrice = activeStyles?.length ? Math.min(...activeStyles.map((style) => style.price_cents)) : options?.styleSummary?.price_cents;
  const styleInStock = activeStyles?.some((style) => style.stock > 0) ?? (options?.styleSummary?.in_stock === 1);

  const out: CatalogProduct = {
    id: requirePublicId(p.public_id, p.id, 'product'),
    slug: p.slug,
    name: p.name,
    description: p.description,
    short_description: p.short_description,
    tags: displayMaterialTags(p.tags),
    specs: parseSpecsJson(p.specs_json),
    design_story: p.design_story,
    price: money(options?.variantSummary?.price_cents ?? stylePrice ?? p.price_cents, currency),
    // With variants, availability comes from them (the variant is the SKU).
    in_stock: options?.variantSummary
      ? options.variantSummary.in_stock
      : styled ? styleInStock : hasVariants ? variants!.some((v) => availableStock(p, v) > 0) : p.stock > 0,
    variant_label: p.variant_label,
    categories: categoryNames,
    image: new URL(productImageUrl(p.image_key, options?.imageBaseUrl ?? ''), origin).href,
    url: new URL(`/products/${p.slug}`, origin).href,
  };

  if (styled) out.style_required = true;
  if (styled && activeStyles) {
    out.variant_label = hasVariants ? 'Size' : null;
    out.styles = activeStyles.map((style) => ({
      id: requirePublicId(style.public_id, style.id, 'variant'),
      label: style.label,
      price: money(style.price_cents, currency),
      in_stock: style.stock > 0,
      short_description: style.short_description?.trim() || p.short_description,
      images: (options?.styleImages ?? []).filter((image) => image.style_id === style.id)
        .map((image) => new URL(productImageUrl(image.image_key, options?.imageBaseUrl ?? ''), origin).href),
    }));
    out.sizes = (variants ?? []).map((variant) => ({
      id: requirePublicId(variant.public_id, variant.id, 'variant'),
      label: variant.label,
      custom_size: variant.size_kind === 2,
    }));
  } else if (variants) {
    out.variants = variants.map((v) => ({
      id: requirePublicId(v.public_id, v.id, 'variant'),
      label: v.label,
      price: money(v.price_cents, p.currency),
      in_stock: availableStock(p, v) > 0,
      sku: v.sku,
    }));
  }
  if (extras) {
    out.extras = extras.map((e) => ({
      id: requirePublicId(e.public_id, e.id, 'extra'),
      label: e.label,
      price_delta: money(e.price_delta_cents, p.currency),
    }));
  }
  return out;
}

/**
 * A row reaching a public serializer without its public ID is a deploy-order
 * bug (backfill must run before cutover) — fail loudly rather than leak the
 * numeric row ID.
 */
export function requirePublicId(publicId: string | null, rowId: number, kind: string): string {
  if (!publicId) throw new Error(`${kind} row ${rowId} has no public_id — run the backfill`);
  return publicId;
}
