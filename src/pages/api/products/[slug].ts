import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getProductBySlug } from '../../../features/products/db';
import { listProductOptions, listExtras } from '../../../features/products/variants';
import { styleImages } from '../../../features/products/styles';
import { categoriesForProduct } from '../../../features/categories/db';
import { toCatalogProduct } from '../../../features/catalog/serialize';
import { catalogJson, catalogPreflight } from '../../../features/catalog/http';
import { getConfig } from '../../../config';
import { publicOrigin } from '../../../features/http/origin';
import { addCacheTags, productCacheTags } from '../../../features/cache/tags';

export const prerender = false;

export const OPTIONS: APIRoute = () => catalogPreflight();

/** GET /api/products/:slug — one product as catalog JSON (with variants + extras).
    404 if missing/inactive. */
export const GET: APIRoute = async ({ params, url }) => {
  const product = params.slug ? await getProductBySlug(env.DB, params.slug) : null;
  if (!product || product.active !== 1) {
    return catalogJson({ error: 'Product not found' }, 404);
  }
  const [cats, { variants, styles }, extras] = await Promise.all([
    categoriesForProduct(env.DB, product.id),
    listProductOptions(env.DB, product.id),
    listExtras(env.DB, product.id),
  ]);
  const response = catalogJson(
    toCatalogProduct(
      product,
      cats.map((c) => c.name),
      publicOrigin(url.origin, env.CANONICAL_ORIGIN),
      {
        variants,
        extras,
        styles,
        styleImages: await styleImages(env.DB, styles.filter((style) => style.active === 1).map((style) => style.id)),
        currency: getConfig().currency,
        imageBaseUrl: getConfig().images.baseUrl,
      },
    ),
  );
  addCacheTags(response.headers, productCacheTags([product.public_id]));
  return response;
};
