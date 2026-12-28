import type { D1Database } from '@cloudflare/workers-types';
import { listProducts, listNewDropsImages } from '../products/db';
import { categoriesWithProducts, listCategories, childrenOf, type Category } from '../categories/db';
import { getPublishedPageBySlug } from '../pages/db';
import type { ImageDelivery } from '../products/image';
import { buildStorefrontImage, loadProductCards } from './productCard';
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
// Match NewDrops.astro's columns within Home.astro's 72rem container and 3rem
// total horizontal padding. Lazy images can use the rendered width directly.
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
/** A full-bleed banner covers the viewport edge to edge. */
const HERO_BANNER_SIZES = '100vw';
const FEATURED_COUNT = 6;
const MAX_COLLECTIONS = 4;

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
}

export async function loadHomeModel(
  db: D1Database,
  options: HomeModelOptions,
): Promise<HomeModel> {
  const [products, categories, brandPage] = await Promise.all([
    listProducts(db, FEATURED_COUNT),
    options.categoryTree ?? listCategories(db),
    getPublishedPageBySlug(db, 'about'),
  ]);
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
  const [cards, dropsImages] = await Promise.all([
    loadProductCards(db, products, {
      locale: options.locale,
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      currency: options.currency,
      sizes: hero?.layout === 'split' && products.length === 1 ? COMPACT_CARD_SIZES : CARD_SIZES,
      priorityCount: hero || heroSlides.length > 0 ? 0 : 1,
      categoryTree: categories,
      includeCategoryChips: products.length === 1,
    }),
    products.length > 1 ? listNewDropsImages(db, products.map((product) => product.id)) : null,
  ]);
  const homeProducts = cards.map((card, index) => {
    if (!dropsImages) return card;
    const product = products[index];
    const selectedImage = dropsImages.get(product.id);
    const imageOptions = {
      baseUrl: options.imageBaseUrl,
      delivery: options.delivery,
      priority: card.image.priority,
    };
    return {
      ...card,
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
    hero,
    heroSlides,
    collections,
    products: homeProducts,
    brandLink: brandPage ? { text: brandPage.title, href: `/pages/${brandPage.slug}` } : null,
  };
}
