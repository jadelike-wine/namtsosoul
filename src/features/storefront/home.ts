import type { D1Database } from '@cloudflare/workers-types';
import { listProducts, listNewDropsImages } from '../products/db';
import { categoriesWithProducts, listCategories, childrenOf } from '../categories/db';
import { getPublishedPageBySlug } from '../pages/db';
import type { ImageDelivery } from '../products/image';
import { buildStorefrontImage, loadProductCards } from './productCard';
import type { HomeCollectionModel, HomeHeroModel, HomeModel } from './models';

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
/** The only featured card's centred 17rem slot when the hero already shows it. */
const COMPACT_CARD_SIZES = '272px';
/** The split hero paints one portrait frame beside its copy (~45% of the row). */
const HERO_SPLIT_SIZES =
  '(min-width: 1200px) 462px, (min-width: 1024px) calc(42.5vw - 22px), calc(100vw - 48px)';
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
  /** An R2 image key for an owned editorial banner. Empty or null = look for a
   *  product photo instead. */
  heroImageKey?: string | null;
}

export async function loadHomeModel(
  db: D1Database,
  options: HomeModelOptions,
): Promise<HomeModel> {
  const [products, categories, brandPage] = await Promise.all([
    listProducts(db, FEATURED_COUNT),
    listCategories(db),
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
        sizes: HERO_SPLIT_SIZES,
        priority: true,
      }),
      layout: 'split',
    };
  }
  const cards = await loadProductCards(db, products, {
    locale: options.locale,
    baseUrl: options.imageBaseUrl,
    delivery: options.delivery,
    currency: options.currency,
    sizes: hero?.layout === 'split' && products.length === 1 ? COMPACT_CARD_SIZES : CARD_SIZES,
    // A hero image — banner or product-photo split — already owns the LCP
    // slot. Without one, the first featured card is the first real photo that
    // appears on the page instead of being deferred behind no hero at all.
    priorityCount: hero ? 0 : 1,
    categoryTree: categories,
  });
  const dropsImages = await listNewDropsImages(db, products.map((product) => product.id));
  const homeProducts = cards.map((card, index) => {
    const image = dropsImages.get(products[index].id);
    return image ? {
      ...card,
      dropsImage: buildStorefrontImage(image.image_key, image.alt?.trim() || card.name, {
        baseUrl: options.imageBaseUrl,
        delivery: options.delivery,
        sizes: CARD_SIZES,
        priority: card.image.priority,
      }),
    } : card;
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
    collections,
    products: homeProducts,
    brandLink: brandPage ? { text: brandPage.title, href: `/pages/${brandPage.slug}` } : null,
  };
}
