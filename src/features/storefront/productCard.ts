import type { D1Database } from '@cloudflare/workers-types';
import { listCardImageAlts, type Product } from '../products/db';
import { productImageSources, type ImageDelivery, type ProductImageUsage } from '../products/image';
import { requirePublicId } from '../catalog/serialize';
import { stockState } from '../products/stock';
import { variantSummaries, type VariantSummary } from '../products/styles';
import { displayMaterialTags } from '../products/form';
import {
  cardCategoryNames,
  categoriesForProducts,
  listCategories,
  type Category,
} from '../categories/db';
import { formatMoney } from '../../money';
import { isServiceProduct } from './addonServices';
import type { ProductCardModel, StorefrontImage } from './models';

/**
 * Builders that turn authoritative product data into the presentation models
 * store-owned templates receive. The builders are pure: no D1, no R2, no request
 * context. Every decision a template must not make — which delivery mode, which
 * width ladder, how money reads, whether the row is purchasable — is made here.
 * `loadProductCards` is the one async entry point: it does the bulk category
 * reads a grid needs and hands rows to those pure builders.
 */

export interface StorefrontImageOptions {
  /** config.images.baseUrl. Empty string keeps original `/images/...` delivery. */
  baseUrl?: string;
  /** The store's runtime image-delivery setting, already read from settings. */
  delivery?: ImageDelivery;
  /** Browser sizing hint for the slot this image occupies. */
  sizes?: string;
  usage?: ProductImageUsage;
  /**
   * Marks the page's likely LCP image. Upstream owns this, not the template:
   * it selects the eager/high-priority attributes and the default image usage.
   */
  priority?: boolean;
}

/**
 * Resolve an image key into final URLs. An explicit slot can override the
 * default card or detail ladder without affecting loading priority.
 */
export function buildStorefrontImage(
  imageKey: string | null,
  alt: string,
  options: StorefrontImageOptions = {},
): StorefrontImage {
  const priority = options.priority ?? false;
  const sources = productImageSources(imageKey, {
    baseUrl: options.baseUrl,
    delivery: options.delivery,
    usage: options.usage ?? (priority ? 'detail' : 'card'),
    sizes: options.sizes,
  });

  return {
    src: sources.src,
    ...(sources.srcset ? { srcset: sources.srcset } : {}),
    ...(sources.sizes ? { sizes: sources.sizes } : {}),
    alt,
    priority,
  };
}

export interface ProductCardOptions extends StorefrontImageOptions {
  locale?: 'en' | 'zh-CN';
  /** Clock for the new-arrival badge window; tests pin it, loaders omit it. */
  now?: Date;
  /**
   * Currency to format the price in. Required, not defaulted: a default would
   * either read the store config — making this builder binding-aware, which is
   * what it must not be — or silently format in the wrong currency. Loaders
   * pass the store's configured currency.
   */
  currency: string;
  /** The product's categories from the batched categoriesForProducts read.
   *  Omitted = the product shows material chips only. */
  categories?: Category[];
  /** The full category list, so chip selection can prefer leaf categories.
   *  Falls back to `categories` when omitted. */
  categoryTree?: Category[];
  /** Precomputed variant price/stock summary; omitted = derive from the row
   *  alone (no variants), which is what pure fixtures exercise. */
  variantSummary?: VariantSummary;
  /** Authored alt for the card image (product_images.alt for the row whose
   *  key the card shows), from the batched listCardImageAlts read. Omitted or
   *  blank = fall back to the localized product name. */
  imageAlt?: string | null;
}

/**
 * NEW badge window, shared by catalog cards and the home NEW DROPS selector
 * so both surfaces badge the same products. Restrained by design: only items
 * listed within this many days carry a badge, so a slow catalog does not
 * badge everything forever (30 days from `created_at`).
 */
export const NEW_BADGE_DAYS = 30;

/** Localized new-arrival badge, or undefined outside the window. */
export function newArrivalBadge(
  product: Pick<Product, 'created_at'>,
  locale: 'en' | 'zh-CN' | undefined,
  now: Date = new Date(),
): string | undefined {
  // D1 stores `datetime('now')` as 'YYYY-MM-DD HH:MM:SS' (UTC, no zone).
  const raw = product.created_at?.trim();
  if (!raw) return undefined;
  const listed = Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  if (!Number.isFinite(listed)) return undefined;
  const ageMs = now.getTime() - listed;
  if (ageMs < 0 || ageMs > NEW_BADGE_DAYS * 24 * 60 * 60 * 1000) return undefined;
  return locale === 'zh-CN' ? '新品' : 'New';
}

/** Options for a whole page's card grid, built from one bulk category read. */
export interface ProductCardListOptions extends StorefrontImageOptions {
  locale?: 'en' | 'zh-CN';
  currency: string;
  /** How many leading cards are the page's likely LCP image. Default 0. */
  priorityCount?: number;
  /** An already-loaded category tree, avoiding a second listCategories read. */
  categoryTree?: Category[];
  /** The homepage carousel omits category chips. Defaults to true. */
  includeCategoryChips?: boolean;
  /** Variant summaries the caller already read (e.g. the home loader, which
   *  filters sections by the same purchasability rule); omitted = read here. */
  variantSummaries?: Map<number, VariantSummary>;
  /** Card image alts the caller already read; omitted = read here, batched. */
  imageAlts?: Map<number, string>;
}

/**
 * Category and material chips in card order: category names first, then
 * material tags, with case-insensitive repeats dropped. Empty when a product
 * has neither.
 */
export function productCardChips(categoryNames: string[], materialTags: string[]): string[] {
  const chips: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...categoryNames, ...materialTags]) {
    const label = raw.trim();
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    chips.push(label);
  }
  return chips;
}

function cardCategoryNamesFor(options: ProductCardOptions): string[] {
  const assigned = options.categories ?? [];
  return cardCategoryNames(assigned, options.categoryTree ?? assigned, 2);
}

/**
 * A product row as a card. Throws on a row without a public ID, matching the
 * catalog serializers: that is a deploy-order bug, and failing loudly beats
 * rendering a numeric row ID into a public page.
 */
export function buildProductCard(
  product: Product,
  options: ProductCardOptions,
): ProductCardModel {
  const summary = options.variantSummary;
  const priceCents = summary?.price_cents ?? product.price_cents;
  const compareAtCents = summary?.compare_at_cents ?? product.compare_at_cents ?? null;
  return {
    id: requirePublicId(product.public_id, product.id, 'product'),
    name: options.locale === 'zh-CN' ? product.name_zh?.trim() || product.name : product.name,
    href: `/products/${product.slug}`,
    image: buildStorefrontImage(
      product.image_key,
      // Authored product_images.alt when the loader read one; otherwise the
      // (localized) product name — an empty alt on a product photo is worse
      // than the name. Decorative slots override this to '' in the template.
      options.imageAlt?.trim() ||
        (options.locale === 'zh-CN' ? product.name_zh?.trim() || product.name : product.name),
      options,
    ),
    // The store's currency, not the row's: a product row can carry a legacy
    // currency, and the catalog has always displayed one consistent currency.
    // Lowest purchasable variant price when a summary was read, else the
    // product price. Never a compare-at/strikethrough derivation here.
    formattedPrice: formatMoney(priceCents, options.currency),
    priceCents,
    compareAtCents: compareAtCents != null && compareAtCents > priceCents ? compareAtCents : null,
    priceVaries: summary?.price_varies ?? false,
    // Availability only — never the count. With a summary this is the same
    // purchasability rule the home sections filter by; without one it is the
    // product row's own stock bucket.
    inStock: summary ? summary.in_stock : stockState(product.stock) !== 'out',
    // Same 30-day window as the home selector; the card template gives the
    // sold-out pill precedence, so a fresh-but-sold-out row never shows both.
    badge: newArrivalBadge(product, options.locale, options.now),
    lowStock: summary ? summary.low_stock : product.stock >= 1 && product.stock <= 5,
    serviceProduct: isServiceProduct(product),
    // The detail page's parser, so both surfaces read one tags column the same way.
    chips: productCardChips(
      cardCategoryNamesFor(options),
      displayMaterialTags(product.tags),
    ),
  };
}

/**
 * Every record grid's entry point: category map and category tree are read in
 * bulky batches (never per card), then handed to buildProductCard along with
 * the material tags it parses for itself. Callers own query semantics and only
 * pass presentation options.
 */
export async function loadProductCards(
  db: D1Database,
  products: Product[],
  options: ProductCardListOptions,
): Promise<ProductCardModel[]> {
  if (products.length === 0) return [];
  const includeCategoryChips = options.includeCategoryChips ?? true;
  const [byProduct, fetchedTree, summaries, imageAlts] = await Promise.all([
    includeCategoryChips ? categoriesForProducts(db, products.map((product) => product.id)) : null,
    options.categoryTree ?? (includeCategoryChips ? listCategories(db) : undefined),
    options.variantSummaries ?? variantSummaries(db, products),
    options.imageAlts ?? listCardImageAlts(db, products.map((product) => product.id)),
  ]);
  const categoryTree = options.categoryTree ?? fetchedTree;
  const priorityCount = options.priorityCount ?? 0;
  return products.map((product, index) =>
    buildProductCard(product, {
      variantSummary: summaries.get(product.id),
      imageAlt: imageAlts.get(product.id),
      baseUrl: options.baseUrl,
      locale: options.locale,
      delivery: options.delivery,
      currency: options.currency,
      usage: options.usage,
      sizes: options.sizes,
      priority: index < priorityCount,
      categories: byProduct?.get(product.id) ?? [],
      categoryTree,
    }),
  );
}
