import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { listProducts, countProducts } from '../../../features/products/db';
import { categoriesForProducts } from '../../../features/categories/db';
import { styleSummaries, variantSummaries } from '../../../features/products/styles';
import { getSearchProvider } from '../../../features/search';
import { toCatalogProduct } from '../../../features/catalog/serialize';
import { catalogJson, catalogPreflight } from '../../../features/catalog/http';
import { parseCatalogListQuery } from '../../../features/catalog/query';
import { getConfig } from '../../../config';
import { publicOrigin } from '../../../features/http/origin';
import { addCacheTags, productCacheTags } from '../../../features/cache/tags';

export const prerender = false;

export const OPTIONS: APIRoute = () => catalogPreflight();

/**
 * GET /api/products — machine-readable catalog for agents/tools.
 *   ?q=<query>      semantic/keyword search (uses the active search backend)
 *   ?limit=<1-100>  page size (default 24)
 *   ?offset=<0-10000> pagination offset (clamped)
 * Returns active products only, with api_version. Absolute image + product urls.
 */
export const GET: APIRoute = async ({ url }) => {
  const { query: q, limit, offset } = parseCatalogListQuery(url.searchParams);
  const origin = publicOrigin(url.origin, env.CANONICAL_ORIGIN);

  let page;
  let total;
  if (q) {
    const result = await (await getSearchProvider()).search(q, { limit, offset });
    total = result.total;
    page = result.products;
  } else {
    page = await listProducts(env.DB, limit, offset);
    total = await countProducts(env.DB);
  }

  const imageBaseUrl = getConfig().images.baseUrl;
  const ids = page.map((p) => p.id);
  const [categories, styles, summaries] = await Promise.all([
    categoriesForProducts(env.DB, ids),
    styleSummaries(env.DB, ids),
    // Same summary the storefront cards use: lowest purchasable variant
    // price + pool in_stock, so list price/stock match the card exactly.
    variantSummaries(env.DB, page),
  ]);
  const products = page.map((p) =>
    toCatalogProduct(
      p,
      (categories.get(p.id) ?? []).map((c) => c.name),
      origin,
      {
        imageBaseUrl,
        styleSummary: styles.get(p.id),
        variantSummary: summaries.get(p.id),
        currency: getConfig().currency,
      },
    ),
  );

  const response = catalogJson({ products, total, limit, offset, query: q || null });
  addCacheTags(response.headers, productCacheTags(page.map((product) => product.public_id)));
  return response;
};
