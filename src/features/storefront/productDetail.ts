import { isProductVideoKey } from '../media/url';
import type { D1Database } from '@cloudflare/workers-types';
import type { StoreSettings } from '../settings/db';
import { getProductBySlug, getProductsBySlugs, listProductImages, type Product } from '../products/db';
import {
  ADDON_SERVICE_SLUGS,
  addonBarCopy,
  addonSubtitle,
  isAddonServiceSlug,
  isServiceProduct,
  selectAddonServices,
} from './addonServices';
import { dimensionSpecs, sizeGuideKind } from './sizeGuide';
import { displayMaterialTags, localizedSpecs, parseSpecsJson } from '../products/form';
import { listProductOptions, listExtras } from '../products/variants';
import { styleImages, variantSummaries } from '../products/styles';
import { selectRelated } from './related';
import { categoriesForProduct, listCategories, relatedProducts, type Category } from '../categories/db';
import { blocks, type Block } from '../product-story/db';
import { productFaqs } from '../product-faq/db';
import type { Faq } from '../product-faq/model.ts';
import { timed, type RequestTiming } from '../perf/timing';
import { intentCategories } from '../categories/intent';
import { getRelatedStored, storeRelatedIds } from '../search';
import { enabledMethods } from '../payments';
import { buyBoxExpectation, displaySku, paymentMarkLabels } from './buyBox';
import { resolveSupportEmail } from './supportContact';
import { freeShippingThreshold } from '../shipping/calculator';
import { shippingFor } from '../shipping/effective';
import { markdownExcerpt, renderMarkdown } from '../pages/markdown.ts';
import { productImageSources, productImageUrl, type ImageDelivery } from '../products/image';
import { availableStock, poolsLowStock, stockState } from '../products/stock';
import { isCustomSizeVariant, sizeLabels } from '../products/braceletSize';
import { CART_QTY_MAX, parseAddQuantity } from '../cart/cart';
import { MAX_ITEM_NOTE_LENGTH, parseItemNote } from '../orders/itemNote.ts';
import { catalogPath } from '../settings/home';
import { formatMoney, toMajorUnits, currencyDecimals } from '../../money';
import { productOgPrice, serializeJsonLd } from '../seo/meta';
import { requirePublicId } from '../catalog/serialize';
import { loadProductCards, newArrivalBadge } from './productCard';
import { buildBrandValues } from './brandValues';
import { buildProductStory } from './productStory';
import type {
  ProductDetailModel,
  ProductPurchaseModel,
  ProductSeoModel,
  StorefrontGalleryImage,
  StorefrontImage,
} from './models';

/**
 * The product-detail loader.
 *
 * This route was the densest in the storefront: parallel graph reads, a
 * background backfill, cache tagging, variant and extra availability, gallery
 * derivation, SEO, runtime payment toggles, and two different purchase forms.
 * All of it lives here, so the template receives three finished models and
 * decides only composition.
 *
 * The route keeps what is not presentation: the 404, the metadata tags, the
 * JSON-LD script, and cache tagging.
 */

const RELATED_TARGET = 4;
/** Category candidates read for backfill: deeper than the rail so filtering
 *  out service/sold-out items (see selectRelated) still fills four slots. */
const RELATED_CANDIDATE_LIMIT = 16;
/**
 * Gallery frame widths measured from the product layout: desktop tiles are a
 * fifth of the viewport, tablet tiles just under a quarter (the 2-column grid
 * keeps a full-width container until the phone breakpoint), and a phone
 * carousel frame is the viewport minus the page gutters and slide gap.
 */
const GALLERY_GRID_SIZES =
  '(min-width: 1428px) calc(27.8vw - 45px), (min-width: 1025px) 24.7vw, (min-width: 768px) 24.5vw, calc(100vw - 88px)';
/** A single photo fills the gallery column instead of sharing it with a tile. */
const GALLERY_SINGLE_SIZES =
  '(min-width: 1428px) calc(55.5vw - 88px), (min-width: 768px) 49.3vw, calc(100vw - 48px)';
const THUMBNAIL_SIZES = '64px';
/** Related cards are four-up from 1025px and two-up below that. */
const RELATED_CARD_SIZES =
  '(min-width: 1025px) calc(25vw - 40px), (min-width: 768px) calc(46.5vw - 10px), calc(50vw - 36px)';

export type LoadedProductDetail =
  | { status: 'not_found' }
  | {
      status: 'ok';
      model: ProductDetailModel;
      seo: ProductSeoModel;
      purchase: ProductPurchaseModel;
      /** Cache tags for the response; the route attaches them. */
      cacheTagIds: (string | null)[];
      /** Set when the semantic-neighbour column was empty and should be
       *  backfilled after the response is sent. */
      backfillRelated: (() => Promise<void>) | null;
      /** Product story blocks, read in the loader's parallel graph. */
      storyBlocks: Block[];
      /** Product FAQs, read in the loader's parallel graph. */
      faqs: Faq[];
    };

export interface ProductDetailOptions {
  locale?: 'en' | 'zh-CN';
  slug: string | undefined;
  searchParams: URLSearchParams;
  styleForm?: FormData;
  settings: StoreSettings | undefined;
  imageBaseUrl: string;
  delivery: ImageDelivery | undefined;
  currency: string;
  /** Build-time config.email.replyTo; admin email_reply_to wins (supportContact). */
  configReplyTo?: string;
  /** Top-level category whose subtree renders as the "By intention" chip
   *  group. Matches the category name or slug; empty/undefined = no group. */
  intentRoot?: string;
  /** Absolute origin for SEO URLs. */
  origin: string;
  pathname: string;
  /** Category tree already loaded by middleware; avoids a second read. */
  categoryTree?: Category[];
  timing?: RequestTiming;
}

function heroImage(
  product: Product,
  options: ProductDetailOptions,
  sizes: string,
): StorefrontImage {
  const sources = productImageSources(product.image_key, {
    baseUrl: options.imageBaseUrl,
    delivery: options.delivery,
    usage: 'detail',
    sizes,
  });
  return {
    src: sources.src,
    ...(sources.srcset ? { srcset: sources.srcset } : {}),
    ...(sources.sizes ? { sizes: sources.sizes } : {}),
    alt: product.name,
    // The product hero is the page's LCP candidate.
    priority: true,
  };
}

/**
 * Large rendition for the zoom viewer.
 *
 * The inline hero is sized for its tile and, under on-demand delivery, capped
 * by the shared width ladder (max 1024w). A full-screen viewer needs more
 * than that ladder, but not the multi-MB stored original: the `zoom` usage
 * caps it at 1536w, and the browser only requests it after the shopper opens
 * the viewer, so the page's initial payload is unchanged. Without on-demand
 * delivery this stays the original, byte-for-byte.
 */
function fullImage(
  imageKey: string,
  alt: string,
  options: ProductDetailOptions,
): StorefrontImage {
  const sources = productImageSources(imageKey, {
    baseUrl: options.imageBaseUrl,
    delivery: options.delivery,
    usage: 'zoom',
  });
  return {
    src: sources.src,
    ...(sources.srcset ? { srcset: sources.srcset } : {}),
    ...(sources.sizes ? { sizes: sources.sizes } : {}),
    alt,
    priority: false,
  };
}

export async function loadProductDetail(
  db: D1Database,
  options: ProductDetailOptions,
): Promise<LoadedProductDetail> {
  const product = options.slug
    ? await timed(options.timing, 'product', () => getProductBySlug(db, options.slug!))
    : null;
  if (!product) return { status: 'not_found' };

  // Independent once the product is known. Run together so an uncached render
  // pays one concurrent wait instead of a serial chain.
  // Story blocks and FAQs join this graph: they need only the product id the
  // loader already has, so the route no longer pays a serial tail (public-id
  // reverse lookup, then blocks, then FAQs) after the loader returns.
  const graphStart = performance.now();
  const [categories, categoryTree, storedRelated, { variants, styles }, extras, fullGallery, addonRows, storyBlocks, faqs] = await Promise.all([
    categoriesForProduct(db, product.id),
    // The intent-root walk needs the ancestors of each assigned category, and
    // the related cards reuse the tree for leaf ranking. Middleware already
    // read it for the header; only fall back to a fresh read without it.
    options.categoryTree ?? listCategories(db),
    getRelatedStored(product, RELATED_TARGET),
    listProductOptions(db, product.id),
    listExtras(db, product.id),
    listProductImages(db, product.id),
    getProductsBySlugs(db, ADDON_SERVICE_SLUGS),
    options.settings?.productStoryBlocksEnabled ? blocks(db, product.id) : Promise.resolve([]),
    productFaqs(db, product.id),
  ]);
  options.timing?.mark('product-graph', performance.now() - graphStart);
  const intentAssigned = intentCategories(categoryTree, categories, options.intentRoot);

  const semantic = storedRelated ?? [];
  // Eligibility (no service, no sold-out, no self/duplicates) is decided by
  // selectRelated against the same summaries the cards render; the merged
  // map is handed to loadProductCards so it does not re-read them.
  const relatedSummaries = await variantSummaries(db, semantic);
  let related = selectRelated(semantic, product.id, relatedSummaries, RELATED_TARGET);
  if (related.length < RELATED_TARGET) {
    const byCategory = await timed(options.timing, 'product-related-fill', () =>
      relatedProducts(db, product.id, RELATED_CANDIDATE_LIMIT),
    );
    const fresh = byCategory.filter((p) => !relatedSummaries.has(p.id));
    for (const [id, summary] of await variantSummaries(db, fresh)) {
      relatedSummaries.set(id, summary);
    }
    related = selectRelated(
      [...semantic, ...byCategory],
      product.id,
      relatedSummaries,
      RELATED_TARGET,
    );
  }

  const hasVariants = variants.length > 0;
  const hasStyles = styles.length > 0;
  const activeStyles = styles.filter((style) => style.active === 1);
  const form = options.styleForm;
  const styleId = form ? form.get('view_style') : options.searchParams.get('style');
  const selectedStyle = activeStyles.find((style) => style.public_id && style.public_id === styleId);
  const selectedImages = selectedStyle ? await styleImages(db, [selectedStyle.id]) : null;
  const imageIds = new Set(selectedImages?.map((image) => image.id));
  const gallery = selectedImages ? fullGallery.filter((image) => imageIds.has(image.id)) : fullGallery;
  const heroKey = selectedStyle ? gallery[0]?.image_key ?? null : product.image_key;
  const wantedVariant = form ? form.get('variant_id') : options.searchParams.get('size');
  const state = stockState(product.stock);
  // With variants the inventory unit is the variant, so availability comes from
  // them; otherwise from the product's own stock.
  const soldOut = hasStyles ? activeStyles.every((style) => style.stock <= 0)
    : hasVariants ? variants.every((v) => availableStock(product, v) <= 0) : state === 'out';
  // Distinct purchasable pools for the low-stock hint and the quantity cap:
  // a shared variant pool is the product stock counted once, each unshared
  // variant is its own pool, each active style is its own pool.
  const stockPools = hasStyles
    ? activeStyles.map((style) => style.stock)
    : hasVariants
      ? [
          ...(variants.some((v) => v.stock_shared === 1) ? [product.stock] : []),
          ...variants.filter((v) => v.stock_shared !== 1).map((v) => v.stock),
        ]
      : [product.stock];

  const variantPrices = (hasStyles ? activeStyles : variants).map((v) => v.price_cents);
  const displayPriceCents = selectedStyle?.price_cents ?? (variantPrices.length ? Math.min(...variantPrices) : product.price_cents);
  const priceVaries = !selectedStyle && variantPrices.length > 1 && Math.min(...variantPrices) !== Math.max(...variantPrices);

  // A variant's linked image reaches the markup as the gallery anchor — a pimg_
  // public ID, never the row FK and never the storage key. The old image_key
  // fallback published R2 object names into DOM ids and data-image-id, which is
  // the same boundary violation as leaking a row ID: a public page should say
  // nothing about how the store names its objects.
  const galleryAnchor = (imageId: number | null): string => {
    const image = imageId == null ? undefined : gallery.find((g) => g.id === imageId);
    return image ? requirePublicId(image.public_id, image.id, 'product image') : '';
  };
  // No silent pre-selection: with several options the shopper must choose
  // (the radios are required), or the first in-stock size ships by default
  // and cross-border size exchanges are the expensive kind. A deep link
  // (?size=) or a re-rendered form still pre-selects what was asked for,
  // and a lone option selects itself.
  const requestedVariantIndex = wantedVariant
    ? variants.findIndex((v) => v.public_id === wantedVariant && (hasStyles || availableStock(product, v) > 0))
    : variants.length === 1 && (hasStyles || availableStock(product, variants[0]!) > 0) ? 0 : -1;

  // More than one gallery row is a tile in the desktop two-column grid (and a
  // full slide in the phone carousel); one or none is the single full-width
  // photo. Each frame gets the `sizes` string matching the slot it really fills.
  const gallerySizes = gallery.length > 1 ? GALLERY_GRID_SIZES : GALLERY_SINGLE_SIZES;

  const images: StorefrontGalleryImage[] = gallery.map((image, index) => {
    const video = isProductVideoKey(image.image_key);
    const photoKey = video ? product.image_key : image.image_key;
    const hero = productImageSources(photoKey, {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      usage: 'detail',
      sizes: gallerySizes,
    });
    const thumbnail = productImageSources(photoKey, {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      usage: 'thumbnail',
      sizes: THUMBNAIL_SIZES,
    });
    return {
      anchor: requirePublicId(image.public_id, image.id, 'product image'),
      // The first frame is what a shopper sees before scrolling, so it is the
      // page's LCP candidate. Saying so on the model keeps the rendered
      // attributes and the fade decision from drifting apart.
      hero: { ...hero, alt: image.alt || product.name, priority: index === 0 },
      full: photoKey
        ? fullImage(photoKey, image.alt || product.name, options)
        : { ...hero, alt: image.alt || product.name, priority: false },
      ...(video ? { videoSrc: productImageUrl(image.image_key, options.imageBaseUrl) } : {}),
      thumbnail: { ...thumbnail, alt: '', priority: false },
    };
  });

  const offered = options.settings ? enabledMethods(options.settings) : [];
  const canCheckout = offered.length > 0;
  const cartEnabled = options.settings?.cartEnabled ?? true;
  const buyNowEnabled = options.settings?.buyNowEnabled ?? true;

  // og:image / JSON-LD image: the detail transform (768w) when delivery
  // provides one, not the multi-MB original social scrapers would fetch.
  // Original delivery and missing images keep the previous URL.
  const imagePath = productImageSources(heroKey, {
    baseUrl: options.imageBaseUrl,
    delivery: options.delivery,
    usage: 'detail',
  }).src;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    // Same single-agreed-SKU rule as the printed buy box; absent otherwise.
    ...(displaySku([...styles, ...variants].map((row) => row.sku))
      ? { sku: displaySku([...styles, ...variants].map((row) => row.sku)) }
      : {}),
    // Structured data wants prose, not Markdown syntax characters.
    ...(product.description ? { description: markdownExcerpt(product.description, 5000) } : {}),
    image: new URL(imagePath, options.origin).href,
    offers: {
      '@type': 'Offer',
      // The SAME currency the page displays. These previously disagreed: the
      // header formatted in the store currency while JSON-LD and the live-price
      // script announced the product row's, so a legacy row advertised one
      // currency and rendered another, and picking a variant switched between
      // them mid-page.
      price: toMajorUnits(displayPriceCents, options.currency).toFixed(
        currencyDecimals(options.currency),
      ),
      priceCurrency: options.currency.toUpperCase(),
      availability: (selectedStyle ? selectedStyle.stock <= 0 : soldOut) ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
      url: new URL(options.pathname, options.origin).href,
    },
  };

  return {
    status: 'ok',
    cacheTagIds: [
      product.public_id,
      ...related.map((candidate) => candidate.public_id),
      // The add-on bar renders service prices on this page, so a service edit
      // must purge it too.
      ...addonRows.map((service) => service.public_id),
    ],
    backfillRelated:
      storedRelated === null ? () => storeRelatedIds(product.id, RELATED_TARGET) : null,
    storyBlocks,
    faqs,
    seo: {
      // Operator/import-authored SEO copy wins when present; it previously
      // sat in the row (and the Shopify export) with no storefront consumer.
      title: product.seo_title?.trim() || product.name,
      // Meta/og description: plain text, truncated on a word boundary.
      description: product.seo_description?.trim()
        ? markdownExcerpt(product.seo_description, 160)
        : product.description
          ? markdownExcerpt(product.description, 160)
          : null,
      imagePath,
      imageAlt: gallery[0]?.alt?.trim() || product.name,
      ogPrice: productOgPrice(displayPriceCents, options.currency),
      // Escaped so a product name can't break out of the <script> tag.
      jsonLd: serializeJsonLd(jsonLd),
    },
    model: {
      id: requirePublicId(product.public_id, product.id, 'product'),
      slug: product.slug,
      name: options.locale === 'zh-CN' ? product.name_zh?.trim() || product.name : product.name,
      // Blessing-service add-on bar under the buy buttons. Prices and images
      // come from the service rows (short card copy per ADDON_BAR_COPY); a
      // service never offers itself, and the bar disappears entirely when
      // the cart is switched off.
      addonServices: cartEnabled
        ? selectAddonServices(addonRows, product.slug).map((service) => {
            const sources = productImageSources(service.image_key, {
              baseUrl: options.imageBaseUrl,
              delivery: options.delivery,
              usage: 'thumbnail',
              sizes: '96px',
            });
            const copy = addonBarCopy(service.slug, options.locale);
            return {
              id: requirePublicId(service.public_id, service.id, 'product'),
              slug: service.slug,
              // Short captain-approved card copy; DB name/price untouched.
              name:
                copy?.name ??
                (options.locale === 'zh-CN'
                  ? service.name_zh?.trim() || service.name
                  : service.name),
              subtitle: copy?.subtitle ?? addonSubtitle(service),
              formattedPrice: formatMoney(service.price_cents, options.currency),
              ...(service.compare_at_cents != null &&
              service.compare_at_cents > service.price_cents
                ? {
                    formattedCompareAtPrice: formatMoney(
                      service.compare_at_cents,
                      options.currency,
                    ),
                  }
                : {}),
              image: { ...sources, alt: '', priority: false },
              href: `/products/${service.slug}`,
            };
          })
        : [],
      // The authored short intro wins; otherwise the description excerpt the
      // page has always shown, so an old product keeps its intro.
      summary:
        selectedStyle?.short_description?.trim() ||
        product.short_description?.trim() ||
        (product.description ? markdownExcerpt(product.description, 210) : null),
      materialTags: displayMaterialTags(product.tags),
      // Tolerant read: a malformed specs_json degrades to "no specs", never a
      // 500 on the product page.
      specs: localizedSpecs(parseSpecsJson(product.specs_json), options.locale ?? 'en'),
      description: product.description,
      descriptionHtml: product.description
        ? renderMarkdown(product.description, { baseUrl: options.imageBaseUrl })
        : null,
      // Same renderMarkdown trust boundary as the description: html:false, so
      // an authored <script> is escaped text, never markup.
      designStoryHtml: product.design_story
        ? renderMarkdown(product.design_story, { baseUrl: options.imageBaseUrl })
        : null,
      // One store-wide document, so every product page shares the same
      // brand/craft blocks; a per-product narrative stays in designStoryHtml.
      story: buildProductStory(options.settings?.productStory, {
        imageBaseUrl: options.imageBaseUrl,
        delivery: options.delivery,
      }),
      // One store-wide brand block, never derived from product fields.
      brandValues: buildBrandValues(options.settings?.brandValues),
      formattedPrice: formatMoney(displayPriceCents, options.currency),
      priceCents: hasStyles ? displayPriceCents : product.price_cents,
      currency: options.currency,
      supportEmail: resolveSupportEmail({
        settingsReplyTo: options.settings?.emailReplyTo,
        configReplyTo: options.configReplyTo,
      }),
      priceVaries,
      soldOut,
      badge: soldOut ? undefined : newArrivalBadge(product, options.locale),
      // Buy-box expectation + payment marks (audit ①㉓): shipping threshold
      // from the effective config (only when every zone shares one), rails
      // from the same enabledMethods the buy-now gate uses. Service and
      // digital products ship nothing, so they get no shipping line.
      buyBoxExpectation: buyBoxExpectation({
        shippable: !isServiceProduct(product) && !product.file_key && product.requires_shipping !== 0,
        freeOverCents: freeShippingThreshold(shippingFor(options.settings).config),
        currency: options.currency,
        zh: options.locale === 'zh-CN',
      }),
      paymentMarks: paymentMarkLabels(offered, options.locale === 'zh-CN'),
      sku: displaySku([...styles, ...variants].map((row) => row.sku)),
      // Same display price the header/JSON-LD announce, in major units for
      // GA4; the client swaps in the chosen variant's price at submit time.
      analytics: {
        itemId: requirePublicId(product.public_id, product.id, 'product'),
        itemName: options.locale === 'zh-CN' ? product.name_zh?.trim() || product.name : product.name,
        priceMajor: toMajorUnits(displayPriceCents, options.currency),
        currency: options.currency.toUpperCase(),
        decimals: currencyDecimals(options.currency),
      },
      // Low across every distinct pool (variant/style products included);
      // a selected style already shows its exact count, so no duplicate hint.
      lowStock: !selectedStyle && poolsLowStock(stockPools),
      styleStock: selectedStyle?.stock,
      digitalDelivery: Boolean(product.file_key),
      serviceProduct: isServiceProduct(product),
      sizeGuideKind: sizeGuideKind({
        specs: parseSpecsJson(product.specs_json),
        categorySlugs: categories.map((category) => category.slug),
      }),
      sizeGuideDimensions: dimensionSpecs(
        localizedSpecs(parseSpecsJson(product.specs_json), options.locale ?? 'en'),
      ),
      categories: categories.map((category) => ({
        text: category.name,
        href: `/categories/${category.slug}`,
      })),
      // The intent group is a view over the assigned categories: the full
      // breadcrumb list above stays untouched, and these are shown as filled
      // chips above the outlined material tags.
      intentCategories: intentAssigned.map((category) => ({
        text: category.name,
        href: `/categories/${category.slug}`,
      })),
      images,
      heroImage: selectedStyle
        ? images[0]?.hero ?? heroImage({ ...product, image_key: null }, options, gallerySizes)
        : heroImage(product, options, gallerySizes),
      ...(heroKey
        ? { heroFullImage: selectedStyle && images[0] ? images[0].full : fullImage(heroKey, product.name, options) }
        : {}),
      related: await timed(options.timing, 'product-related-cards', () => loadProductCards(db, related, {
        locale: options.locale,
        baseUrl: options.imageBaseUrl,
        delivery: options.delivery,
        currency: options.currency,
        // Distinct usage so the scoped delivery mode transforms the related
        // rail (part of the product page) without transforming every
        // catalog card; same ladder/sizes as a card.
        usage: 'related-card',
        sizes: RELATED_CARD_SIZES,
        categoryTree,
        variantSummaries: relatedSummaries,
      })),
      backHref: catalogPath(options.settings?.homePage),
      error: options.searchParams.get('error'),
    },
    purchase: {
      productId: requirePublicId(product.public_id, product.id, 'product'),
      cartAction: '/api/cart',
      expressAction: '/express',
      hasOptions: hasStyles || hasVariants || extras.length > 0,
      soldOut,
      showAddToCart: cartEnabled,
      // Buy now is express (it skips the cart), so it survives the cart being
      // switched off — but not the absence of any rail that can take money.
      showBuyNow: buyNowEnabled && canCheckout,
      variantLabel: hasStyles ? (options.locale === 'zh-CN' ? '尺码' : 'Size') : product.variant_label,
      ...(hasStyles ? { styles: {
        action: options.pathname,
        choices: activeStyles.map((style) => ({
          id: requirePublicId(style.public_id, style.id, 'variant'),
          label: style.label,
          soldOut: style.stock <= 0,
        })),
        selectedId: selectedStyle?.public_id ?? null,
        canBuy: !!selectedStyle && selectedStyle.stock > 0,
        displayUnit: form?.get('display_unit') === 'cm' ? 'cm' as const : 'in' as const,
        customSize: String(form?.get('custom_size') ?? '').slice(0, 20),
        customSizeUnit: form?.get('custom_size_unit') === 'in' ? 'in' as const : 'cm' as const,
        qty: parseAddQuantity(form?.get('qty')) ?? 1,
        note: parseItemNote(form?.get('item_note')) ?? '',
        extras: new Set((form?.getAll('extra') ?? []).map(String)),
      } } : {}),
      variants: variants.map((variant, index) => ({
        id: requirePublicId(variant.public_id, variant.id, 'variant'),
        label: variant.label,
        formattedPrice: hasStyles ? '' : formatMoney(variant.price_cents, options.currency),
        priceCents: hasStyles ? displayPriceCents : variant.price_cents,
        soldOut: !hasStyles && availableStock(product, variant) <= 0,
        defaultSelected: index === requestedVariantIndex,
        imageAnchor: hasStyles ? '' : galleryAnchor(variant.image_id),
        sizeLabels: variant.size_kind === 1 ? sizeLabels(variant.label) : null,
        customSize: isCustomSizeVariant(variant),
      })),
      extras: extras.map((extra) => ({
        id: requirePublicId(extra.public_id, extra.id, 'extra'),
        label: extra.label,
        formattedPriceDelta: formatMoney(extra.price_delta_cents, options.currency),
        priceDeltaCents: extra.price_delta_cents,
      })),
      // Quantity cap stays the cart-wide maximum: capping at a pool size
      // would publish the exact stock count in the markup. A blessing
      // service is one per order (the cart route forces qty 1), so its own
      // page must not offer a stepper up to 99 that silently becomes 1.
      maxQty: isAddonServiceSlug(product.slug) ? 1 : CART_QTY_MAX,
      noteMaxLength: MAX_ITEM_NOTE_LENGTH,
      serviceProduct: isServiceProduct(product),
    },
  };
}
