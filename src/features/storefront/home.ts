import type { D1Database } from '@cloudflare/workers-types';
import { listProducts } from '../products/db';
import { listCategories, childrenOf } from '../categories/db';
import type { ImageDelivery } from '../products/image';
import { buildProductCard } from './productCard';
import type { HomeModel } from './models';

/**
 * The brand-homepage loader.
 *
 * Everything the Home template must not do lives here: reading D1 and turning
 * rows into presentation models. The template receives a finished model and
 * decides only how it looks — copy, layout, and the hero treatment are
 * store-owned template concerns, not data ones.
 */

/** Matches the card slot in the featured grid. */
const CARD_SIZES = '(min-width: 1024px) 352px, calc(50vw - 36px)';
const FEATURED_COUNT = 3;
const MAX_COLLECTIONS = 4;

export interface HomeModelOptions {
  /** config.images.baseUrl. Empty string keeps original `/images/...` delivery. */
  imageBaseUrl: string;
  currency: string;
  /** The store's runtime image-delivery setting, already read from settings. */
  delivery?: ImageDelivery;
  /** An R2 image key for the hero background. Empty or null = the gradient. */
  heroImageKey?: string | null;
}

export async function loadHomeModel(
  db: D1Database,
  options: HomeModelOptions,
): Promise<HomeModel> {
  const [products, categories] = await Promise.all([
    listProducts(db, FEATURED_COUNT),
    listCategories(db),
  ]);

  return {
    heroImage: options.heroImageKey
      ? `${options.imageBaseUrl}/images/${options.heroImageKey}`
      : null,
    collections: childrenOf(categories, null)
      .slice(0, MAX_COLLECTIONS)
      .map((category) => ({ text: category.name, href: `/categories/${category.slug}` })),
    products: products.map((product) =>
      buildProductCard(product, {
        baseUrl: options.imageBaseUrl,
        delivery: options.delivery,
        currency: options.currency,
        sizes: CARD_SIZES,
        // The hero, not the cards, is the homepage's likely LCP image.
        priority: false,
      }),
    ),
  };
}
