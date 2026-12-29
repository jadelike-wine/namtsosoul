import type { D1Database } from '@cloudflare/workers-types';
import { listProducts, listNewDropsImages, listSelectionCandidates, type Product } from '../products/db';
import { variantSummaries, type VariantSummary } from '../products/styles';
import { isServiceProduct } from './addonServices';

export { isServiceProduct } from './addonServices';
import { formatMoney } from '../../money';
import { localizedSpecs, materialTagList, parseSpecsJson } from '../products/form';
import { categoriesWithProducts, listCategories, childrenOf, type Category } from '../categories/db';
import { getPublishedPageBySlug } from '../pages/db';
import type { ImageDelivery } from '../products/image';
import { buildStorefrontImage, loadProductCards } from './productCard';
import { timed, type RequestTiming } from '../perf/timing';
import type { HomeCollectionModel, HomeHeroModel, HomeHeroSlideModel, HomeModel } from './models';
import {
  activeHeroSlides,
  HERO_PLACEHOLDER_COPY,
  type ParsedHeroSlides,
} from '../settings/heroSlides';

/**
 * The brand-homepage loader.
 *
 * Everything the Home template must not do lives here: reading D1 and turning
 * rows into presentation models. The template receives a finished model and
 * decides only how it looks — copy, layout, and the hero treatment are
 * store-owned template concerns, not data ones.
 */

/** Matches the card slot in the shared two/three-column featured grid. */
const CARD_SIZES =
  '(min-width: 900px) 60vw, 75vw';
// Match ProductSelector.astro's columns within Home.astro's 72rem container
// and 3rem total horizontal padding: desktop stage 3fr / chooser 2fr, mobile
// stage 3fr beside a single-column chooser. Lazy images can use the rendered
// width directly. This is the single source for selector slot sizes.
const DROPS_LARGE_SIZES =
  'auto, (scripting: none) min(69rem, calc(100vw - 3rem)), ' +
  '(min-width: 72rem) 653px, (min-width: 900px) calc(60vw - 38px), calc(75vw - 45px)';
const DROPS_SMALL_SIZES =
  'auto, (scripting: none) min(363px, calc(33.33vw - 20px)), ' +
  '(min-width: 72rem) 212px, (min-width: 900px) calc(20vw - 18px), calc(25vw - 19px)';
const DROPS_THUMBNAIL_SIZES =
  'auto, (min-width: 72rem) 210px, (min-width: 900px) calc(20vw - 21px), calc(25vw - 15px)';
/** The only featured card's centred 17rem slot when the hero already shows it. */
const COMPACT_CARD_SIZES = '272px';
/** The split hero paints one portrait frame beside its copy (~45% of the row). */
const HERO_SPLIT_SIZES =
  '(min-width: 72rem) 466px, (min-width: 768px) calc(42.5vw - 24px), calc(100vw - 50px)';
/**
 * A full-bleed banner/carousel covers the viewport edge to edge (inset: 0,
 * no max-width in Home.astro), so 100vw is exact; the home-hero width ladder
 * carries the intermediate rungs that keep the browser from overshooting.
 */
const HERO_BANNER_SIZES = '100vw';
/** NEW DROPS window: the newest purchasable physical products. */
const FEATURED_COUNT = 6;
/** KAILASH SELECTION window: curated products, independently queried. */
const SELECTION_COUNT = 6;
/**
 * Candidate pool depth for each section. Sold-out and ritual/service rows are
 * skipped and backfilled from this pool, so it runs well past the window;
 * a catalog with more ineligible rows than this at the top simply yields a
 * shorter section (never padded with sold-out or service products).
 */
const CANDIDATE_POOL = 60;
const MAX_COLLECTIONS = 4;

/**
 * Tags that mark a product as curated for KAILASH SELECTION when no admin
 * pick covers it: tag a product `featured` (or `selection` / `精选`) and it
 * leads the section after any configured picks.
 */
const SELECTION_TAGS = new Set(['featured', 'selection', '精选']);

function isSelectionTagged(product: Product): boolean {
  return materialTagList(product.tags).some((tag) => SELECTION_TAGS.has(tag.toLowerCase()));
}

/**
 * NEW DROPS badge window. Restrained by design: only section items listed
 * within this many days carry a badge, so a slow catalog does not badge the
 * whole rail forever. Assumption (B 定稿 asks for restraint, no number):
 * 30 days from `created_at`.
 */
export const NEW_BADGE_DAYS = 30;

/** Localized new-arrival badge for a NEW DROPS item, or undefined. */
export function selectorBadge(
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

/** Spec names that carry a material/craft curation reason. */
const REASON_SPEC_NAMES = new Set([
  'material', 'materials', 'craft', 'craftsmanship', 'technique', 'making',
  '材质', '材料', '工艺', '制作', '制作工艺',
]);
/** Tags that are curation markers, not material copy. */
const NON_MATERIAL_TAGS = new Set([...SELECTION_TAGS, 'new', '新品', 'new arrival', 'new arrivals']);

/**
 * SELECTION curation reason from the product's own data only: material/craft
 * spec values first, else up to two material tags. No reliable source =
 * undefined (render nothing) — copy is never invented here.
 */
export function selectionReason(
  product: Pick<Product, 'tags' | 'specs_json'>,
  locale: 'en' | 'zh-CN' | undefined,
): string | undefined {
  const specs = localizedSpecs(parseSpecsJson(product.specs_json), locale ?? 'en')
    .filter((spec) => REASON_SPEC_NAMES.has(spec.name.trim().toLowerCase()))
    .map((spec) => spec.value.trim())
    .filter(Boolean);
  const parts = specs.length > 0
    ? specs.slice(0, 2)
    : materialTagList(product.tags)
        .filter((tag) => !NON_MATERIAL_TAGS.has(tag.toLowerCase()))
        .slice(0, 2);
  const reason = [...new Set(parts)].join(' · ').trim();
  if (!reason) return undefined;
  return reason.length > 60 ? `${reason.slice(0, 59).trimEnd()}…` : reason;
}

/**
 * Split candidate pools into the two home sections. Both pools arrive
 * newest-first; `summaries` carries the same purchasability rule the cards
 * render (`inStock`), so filtering and display can never disagree.
 *
 * NEW DROPS is the newest purchasable physical products. SELECTION is
 * independent of that window: admin-configured picks in their stored order,
 * then featured/selection-tagged, then newest backfill — always excluding
 * NEW DROPS picks, sold-out, and service products. Either section may come
 * back short; neither is padded with ineligible products.
 */
export function selectHomeSections(
  dropsPool: readonly Product[],
  selectionPool: readonly Product[],
  configuredIds: readonly number[],
  summaries: ReadonlyMap<number, VariantSummary>,
): { drops: Product[]; selection: Product[] } {
  const eligible = (product: Product) =>
    !isServiceProduct(product) && (summaries.get(product.id)?.in_stock ?? product.stock > 0);
  const drops = dropsPool.filter(eligible).slice(0, FEATURED_COUNT);
  const dropsIds = new Set(drops.map((product) => product.id));
  const byId = new Map(selectionPool.map((product) => [product.id, product]));
  const seen = new Set<number>();
  const selection: Product[] = [];
  const take = (product: Product | undefined) => {
    if (!product || selection.length >= SELECTION_COUNT) return;
    if (seen.has(product.id) || dropsIds.has(product.id) || !eligible(product)) return;
    seen.add(product.id);
    selection.push(product);
  };
  for (const id of configuredIds) take(byId.get(id));
  for (const product of selectionPool) if (isSelectionTagged(product)) take(product);
  for (const product of selectionPool) take(product);
  return { drops, selection };
}

/**
 * Collection slugs that can serve as a section's "view all" target, in
 * preference order. No matching category with products = hide the link
 * rather than pointing both sections at the generic catalog.
 */
const VIEW_ALL_SLUGS = {
  drops: ['new-drops', 'new-arrivals', 'latest-arrivals', 'new'],
  selection: ['kailash-selection', 'selection', 'featured', 'curated'],
} as const;

function viewAllHref(categories: Category[], candidates: readonly string[]): string | null {
  const withProducts = categoriesWithProducts(categories);
  for (const slug of candidates) {
    if (withProducts.some((category) => category.slug === slug)) return `/categories/${slug}`;
  }
  return null;
}

/**
 * The rendered slot of a category photo depends on how many categories carry
 * one: a single card is capped at 23rem, two at 44rem, three-up and four-up
 * share the 72rem column. Below the desktop breakpoint the grid is two-up.
 */
function collectionSizes(imageCount: number): string {
  if (imageCount === 1) return '(min-width: 420px) 368px, calc(100vw - 48px)';
  if (imageCount === 2) return '(min-width: 752px) 342px, calc(50vw - 32px)';
  if (imageCount === 3) {
    return '(min-width: 1152px) 351px, (min-width: 1024px) calc(32vw - 16px), calc(50vw - 25px)';
  }
  return '(min-width: 1152px) 257px, (min-width: 1024px) calc(23.5vw - 12px), calc(50vw - 25px)';
}

export interface HomeModelOptions {
  locale?: 'en' | 'zh-CN';
  /** config.images.baseUrl. Empty string keeps original `/images/...` delivery. */
  imageBaseUrl: string;
  currency: string;
  /** The store's runtime image-delivery setting, already read from settings. */
  delivery?: ImageDelivery;
  /** Category tree already loaded with the storefront menus. */
  categoryTree?: Category[];
  /** An R2 image key for an owned editorial banner. Empty or null = look for a
   *  product photo instead. */
  heroImageKey?: string | null;
  /** Parsed hero carousel setting. Absent = placeholder slides from product
   *  photos; configured empty/disabled/invalid = classic hero fallback. */
  heroSlides?: ParsedHeroSlides;
  /** Admin-configured KAILASH SELECTION picks (settings home_selection_product_ids),
   *  in display order. Absent/empty = tags + newest backfill only. */
  selectionProductIds?: readonly number[];
  /** Segment timing collector from middleware (TTFB instrumentation). */
  timing?: RequestTiming;
}

export async function loadHomeModel(
  db: D1Database,
  options: HomeModelOptions,
): Promise<HomeModel> {
  // Two independent candidate reads in parallel: NEW DROPS from the newest
  // products, SELECTION from configured picks + tagged + newest backfill
  // across the whole catalog. Variant summaries then apply one shared
  // purchasability rule to both pools before either window is cut.
  const configuredIds = options.selectionProductIds ?? [];
  const poolsStart = performance.now();
  const [dropsPool, selectionPool, categories, brandPage] = await Promise.all([
    listProducts(db, CANDIDATE_POOL),
    listSelectionCandidates(db, configuredIds, CANDIDATE_POOL),
    options.categoryTree ?? listCategories(db),
    getPublishedPageBySlug(db, 'about'),
  ]);
  options.timing?.mark('home-pools', performance.now() - poolsStart);
  const poolById = new Map<number, Product>();
  for (const product of [...dropsPool, ...selectionPool]) poolById.set(product.id, product);
  const summaries = await timed(options.timing, 'home-summaries', () =>
    variantSummaries(db, [...poolById.values()]),
  );
  const { drops: products, selection: selectionProducts } = selectHomeSections(
    dropsPool,
    selectionPool,
    configuredIds,
    summaries,
  );
  const bannerKey = options.heroImageKey?.trim() || null;
  const photoProduct = bannerKey ? undefined : products.find((product) => product.image_key?.trim());
  let hero: HomeHeroModel | null = null;
  if (bannerKey) {
    hero = {
      image: buildStorefrontImage(bannerKey, '', {
        baseUrl: options.imageBaseUrl,
        delivery: options.delivery,
        usage: 'home-hero',
        sizes: HERO_BANNER_SIZES,
        priority: true,
      }),
      layout: 'full-bleed',
    };
  } else if (photoProduct?.image_key) {
    hero = {
      image: buildStorefrontImage(photoProduct.image_key, photoProduct.name, {
        baseUrl: options.imageBaseUrl,
        delivery: options.delivery,
        usage: 'home-hero',
        sizes: HERO_SPLIT_SIZES,
        priority: true,
      }),
      layout: 'split',
    };
  }
  // Cards and editorial images are read once for both sections, in display
  // order: NEW DROPS first, then the ordered selection pool.
  const ordered = [...products, ...selectionProducts];
  const slideImage = (imageKey: string, alt: string, priority: boolean) =>
    buildStorefrontImage(imageKey, alt, {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      usage: 'home-hero',
      sizes: HERO_BANNER_SIZES,
      priority,
    });
  let heroSlides: HomeHeroSlideModel[] = [];
  if (options.heroSlides?.status === 'absent') {
    // Not configured yet: placeholder slides over existing product photos so
    // the carousel can be reviewed on dev before banner art is uploaded.
    heroSlides = products
      .filter((product) => product.image_key?.trim())
      .slice(0, HERO_PLACEHOLDER_COPY.length)
      .map((product, index) => ({
        image: slideImage(product.image_key!, product.name, index === 0),
        ...HERO_PLACEHOLDER_COPY[index]!,
        placeholder: true,
      }));
  } else if (options.heroSlides) {
    heroSlides = activeHeroSlides(options.heroSlides).map((slide, index) => ({
      image: slideImage(slide.imageKey, slide.title, index === 0),
      title: slide.title,
      subtitle: slide.subtitle,
      ctaLabel: slide.ctaLabel,
      ctaHref: slide.ctaHref,
      placeholder: false,
    }));
  }
  const cardsStart = performance.now();
  const [cards, dropsImages] = await Promise.all([
    loadProductCards(db, ordered, {
      locale: options.locale,
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      currency: options.currency,
      sizes: hero?.layout === 'split' && ordered.length === 1 ? COMPACT_CARD_SIZES : CARD_SIZES,
      priorityCount: hero || heroSlides.length > 0 ? 0 : 1,
      categoryTree: categories,
      includeCategoryChips: ordered.length === 1,
      variantSummaries: summaries,
    }),
    ordered.length > 0 ? listNewDropsImages(db, ordered.map((product) => product.id)) : null,
  ]);
  options.timing?.mark('home-cards', performance.now() - cardsStart);
  const homeCards = cards.map((card, index) => {
    const product = ordered[index];
    const selectedImage = dropsImages?.get(product.id);
    // Selector price: lowest purchasable variant price (already the card
    // price), with the localized From marker when variant prices differ.
    // Compare-at passes through formatted; sections do not render it.
    const fromPrice = card.priceVaries ?? false;
    const price = {
      formatted: fromPrice
        ? options.locale === 'zh-CN'
          ? `${card.formattedPrice} 起`
          : `From ${card.formattedPrice}`
        : card.formattedPrice,
      ...(card.compareAtCents != null
        ? { compareAtFormatted: formatMoney(card.compareAtCents, options.currency) }
        : {}),
      fromPrice,
    };
    const imageOptions = {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      priority: card.image.priority,
    };
    // Badge is a NEW DROPS signal; the curation reason is SELECTION-only.
    // Both optional: absent means the component renders nothing.
    const badge = index < products.length ? selectorBadge(product, options.locale) : undefined;
    const reason = index >= products.length ? selectionReason(product, options.locale) : undefined;
    return {
      ...card,
      price,
      ...(badge ? { badge } : {}),
      ...(reason ? { selectionReason: reason } : {}),
      drops: {
        large: buildStorefrontImage(
          selectedImage?.image_key ?? product.image_key,
          selectedImage ? selectedImage.alt?.trim() || card.name : card.image.alt,
          { ...imageOptions, usage: 'drops-large', sizes: DROPS_LARGE_SIZES },
        ),
        small: buildStorefrontImage(product.image_key, card.image.alt, {
          ...imageOptions, usage: 'drops-thumbnail', sizes: DROPS_SMALL_SIZES,
        }),
        thumbnail: buildStorefrontImage(product.image_key, card.image.alt, {
          ...imageOptions, usage: 'drops-thumbnail', sizes: DROPS_THUMBNAIL_SIZES,
        }),
      },
    };
  });

  const topLevel = childrenOf(categoriesWithProducts(categories), null).slice(0, MAX_COLLECTIONS);
  const imageCount = topLevel.filter((category) => category.image_key?.trim()).length;
  const collectionImageSizes = collectionSizes(imageCount);
  const collections: HomeCollectionModel[] = topLevel
    .map((category) => ({
      text: category.name,
      href: `/categories/${category.slug}`,
      image: category.image_key?.trim()
        ? buildStorefrontImage(category.image_key, category.name, {
            baseUrl: options.imageBaseUrl,
            delivery: options.delivery,
            sizes: collectionImageSizes,
          })
        : null,
    }));

  return {
    locale: options.locale ?? 'en',
    hero,
    heroSlides,
    collections,
    products: homeCards.slice(0, products.length),
    productsViewAllHref: viewAllHref(categories, VIEW_ALL_SLUGS.drops),
    selection: homeCards.slice(products.length),
    selectionViewAllHref: viewAllHref(categories, VIEW_ALL_SLUGS.selection),
    brandLink: brandPage ? { text: brandPage.title, href: `/pages/${brandPage.slug}` } : null,
  };
}
