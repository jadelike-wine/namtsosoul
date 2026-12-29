import type { D1Database } from '@cloudflare/workers-types';
import { listProducts, countProducts } from '../products/db';
import { categoriesWithProducts, listCategories, childrenOf, type Category } from '../categories/db';
import { timed, type RequestTiming } from '../perf/timing';
import {
  parseStoreSortQuery,
  storeOrderByClause,
  STORE_SORTS,
  type StoreSort,
} from '../products/sort';
import { MAX_PUBLIC_PAGE, paginate, queryHref } from '../../pagination';
import { addCacheTags, productCacheTags } from '../cache/tags';
import type { ImageDelivery } from '../products/image';
import { loadProductCards } from './productCard';
import type {
  CatalogPageModel,
  StorefrontPaginationItem,
  StorefrontPaginationModel,
  StorefrontSortModel,
} from './models';

/**
 * The catalog loader.
 *
 * Everything a catalog template must not do lives here: parsing and bounding
 * query input, reading D1, tagging the response for cache invalidation, and
 * constructing URLs that keep the catalog's query semantics intact. The template
 * receives a finished model and decides only how it looks.
 */

const PAGE_SIZE = 24;

/** Matches the card slot in the three-column catalog grid. */
const CARD_SIZES =
  '(min-width: 1280px) 349px, (min-width: 1024px) calc(32vw - 18px), calc(50vw - 32px)';

/**
 * Sort links deliberately drop `page`: changing the ordering while holding page
 * 7 lands the shopper in the middle of a list they have not seen.
 *
 * They always carry an explicit `sort` and `dir`, including the defaults — so
 * the default option links to `?sort=newest&dir=desc` rather than to the bare
 * path. That is pre-existing behavior, preserved here deliberately; the bare
 * path renders the same list, which is a duplicate-URL question worth revisiting
 * separately rather than changing inside an extraction.
 */
export function buildSortModel(base: string, sort: string, dir: 'asc' | 'desc'): StorefrontSortModel {
  return {
    options: STORE_SORTS.map((option) => {
      const current = sort === option.sort;
      // Re-clicking the active field flips it; an inactive field applies its own
      // natural direction (price ascending, newest descending).
      const nextDir = current ? (dir === 'asc' ? 'desc' : 'asc') : option.dir;
      return {
        label: option.label,
        href: queryHref(base, { sort: option.sort, dir: nextDir }),
        current,
        direction: current ? dir : null,
        nextDirection: nextDir,
      };
    }),
  };
}

/** Catalog/category href preserving sort. Only the global default
 * (newest/desc) collapses to the bare path; other fields keep dir explicit
 * so page/chip links never depend on bare-parameter defaults. */
export function catalogHref(
  base: string,
  sort: StoreSort,
  dir: 'asc' | 'desc',
  page?: number,
): string {
  return queryHref(base, {
    sort: sort === 'newest' ? undefined : sort,
    dir: sort === 'newest' && dir === 'desc' ? undefined : dir,
    page: page && page > 1 ? page : undefined,
  });
}

/** Inclusive 1-based result range for one page; 0–0 for an empty list. */
export function resultRange(
  page: number,
  pageSize: number,
  total: number,
): { from: number; to: number } {
  if (total <= 0) return { from: 0, to: 0 };
  const from = Math.min(total, (Math.max(1, page) - 1) * pageSize + 1);
  return { from, to: Math.min(total, from + pageSize - 1) };
}

/** Compact page list with gaps, e.g. 1 … 4 5 6 … 20. */
function windowed(current: number, total: number): (number | null)[] {
  const keep = new Set<number>([1, total, current, current - 1, current + 1]);
  const pages = [...keep].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const out: (number | null)[] = [];
  let previous = 0;
  for (const page of pages) {
    if (page - previous > 1) out.push(null);
    out.push(page);
    previous = page;
  }
  return out;
}

export function buildPaginationModel(
  base: string,
  page: number,
  totalPages: number,
  sort: string,
  dir: 'asc' | 'desc',
): StorefrontPaginationModel {
  // Defaults are omitted from the query so page 1 of the default sort is the
  // bare path — the same URL the canonical points at.
  const hrefFor = (target: number) =>
    catalogHref(base, sort as StoreSort, dir, target);

  const items: StorefrontPaginationItem[] =
    totalPages > 1
      ? windowed(page, totalPages).map((target) => ({
          page: target,
          href: target === null ? null : hrefFor(target),
          current: target === page,
        }))
      : [];

  return {
    page,
    totalPages,
    prevHref: page > 1 ? hrefFor(page - 1) : null,
    nextHref: page < totalPages ? hrefFor(page + 1) : null,
    items,
  };
}

export interface CatalogPageOptions {
  locale?: 'en' | 'zh-CN';
  /** The path currently rendering — sort and page links stay on it, so the
   *  catalog works at both `/` and `/products` without hardcoding either. */
  base: string;
  searchParams: URLSearchParams;
  /** Response headers, so product cache tags are attached where they belong. */
  responseHeaders: Headers;
  imageBaseUrl: string;
  delivery: ImageDelivery | undefined;
  /** The store's configured currency, for price display. */
  currency: string;
  eyebrow: string;
  heading: string;
  /** Category tree already loaded by middleware; avoids a second read. */
  categoryTree?: Category[];
  timing?: RequestTiming;
}

export async function loadCatalogPage(
  db: D1Database,
  options: CatalogPageOptions,
): Promise<CatalogPageModel> {
  const { sort, dir } = parseStoreSortQuery(
    options.searchParams.get('sort'),
    options.searchParams.get('dir'),
  );
  // listProducts reads FROM products unaliased; price sorts by card price.
  const order = storeOrderByClause(sort, dir, 'products');

  const headStart = performance.now();
  const [total, categories] = await Promise.all([
    countProducts(db),
    options.categoryTree ?? listCategories(db),
  ]);
  options.timing?.mark('catalog-head', performance.now() - headStart);
  const visibleCategories = categoriesWithProducts(categories);
  const { page, offset, totalPages } = paginate(
    options.searchParams,
    total,
    PAGE_SIZE,
    MAX_PUBLIC_PAGE,
  );
  const products = await timed(options.timing, 'catalog-products', () =>
    listProducts(db, PAGE_SIZE, offset, order),
  );
  const cardsStart = performance.now();
  const cards = await loadProductCards(db, products, {
    locale: options.locale,
    baseUrl: options.imageBaseUrl,
    delivery: options.delivery,
    currency: options.currency,
    sizes: CARD_SIZES,
    // Only the first card is the page's likely LCP image.
    priorityCount: 1,
    // The same list read alongside the count, reused instead of read again.
    categoryTree: categories,
  });

  options.timing?.mark('catalog-cards', performance.now() - cardsStart);
  addCacheTags(
    options.responseHeaders,
    productCacheTags(products.map((product) => product.public_id)),
  );

  const range = resultRange(page, PAGE_SIZE, total);
  return {
    eyebrow: options.eyebrow,
    heading: options.heading,
    total,
    resultFrom: range.from,
    resultTo: range.to,
    categories: [
      ...(childrenOf(visibleCategories, null).length > 0
        ? [
            {
              text: options.locale === 'zh-CN' ? '全部' : 'All',
              href: catalogHref(options.base, sort, dir),
              count: total,
              current: true,
            },
          ]
        : []),
      ...childrenOf(visibleCategories, null).map((category) => ({
        text: category.name,
        href: catalogHref(`/categories/${category.slug}`, sort, dir),
        count: category.product_count ?? 0,
        current: false,
      })),
    ],
    products: cards,
    sort: buildSortModel(options.base, sort, dir),
    pagination: buildPaginationModel(options.base, page, totalPages, sort, dir),
  };
}
