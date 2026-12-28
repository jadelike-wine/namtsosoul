import type { APIRoute } from 'astro';
import { PUBLIC_CACHE_CONTROL } from '../features/cache/public';
import { env } from 'cloudflare:workers';
import { listProducts, countProducts } from '../features/products/db';
import { categoriesWithProducts, listCategories } from '../features/categories/db';
import { listPublishedPages } from '../features/pages/db';
import { publicOrigin } from '../features/http/origin';

export const prerender = false;

export interface SitemapEntry {
  loc: string;
  /** W3C datetime, only where a maintained updated_at backs it. */
  lastmod?: string;
}

/**
 * D1 `datetime('now')` ("YYYY-MM-DD HH:MM:SS", UTC) as a W3C datetime.
 * Anything unparseable yields undefined — a missing lastmod is honest,
 * a fabricated one teaches crawlers to ignore the field.
 */
export function sitemapLastmod(updatedAt: string | null | undefined): string | undefined {
  if (!updatedAt) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(updatedAt.trim());
  if (m) return `${m[1]}T${m[2]}Z`;
  const d = new Date(updatedAt);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/**
 * Every URL the sitemap should list, in order.
 *
 * `/` is the brand home and `/products` is the catalog — different pages,
 * each canonical to itself, so both are listed. When the home page has been
 * pointed at a page or product, `/` renders that target and canonicals to
 * it — so listing `/` would put a non-canonical duplicate in the sitemap
 * (the target is already listed on its own URL).
 *
 * lastmod only for published pages: pages.updated_at is
 * application-maintained on every edit. Products and categories have no
 * updated_at column (created_at only), so emitting one would claim a
 * modification time nobody recorded; add the column before adding theirs.
 *
 * Service products (the blessing add-ons) stay listed: they are real,
 * purchasable product pages with their own copy, linked from every product
 * page's add-on bar — excluding them would hide indexable offers, and the
 * home sections already filter them by a separate rule.
 *
 * Pure and exported so the rule is testable without standing up a request.
 */
export function sitemapEntries(
  origin: string,
  homePage: string | null | undefined,
  data: {
    categories: { slug: string }[];
    products: { slug: string }[];
    pages: { slug: string; updated_at?: string }[];
  },
): SitemapEntry[] {
  return [
    ...(homePage ? [] : [{ loc: `${origin}/` }]),
    { loc: `${origin}/products` },
    ...data.categories.map((c) => ({ loc: `${origin}/categories/${c.slug}` })),
    ...data.products.map((p) => ({ loc: `${origin}/products/${p.slug}` })),
    // Published pages only — drafts must not be discoverable.
    ...data.pages.map((p) => {
      const lastmod = sitemapLastmod(p.updated_at);
      return { loc: `${origin}/pages/${p.slug}`, ...(lastmod ? { lastmod } : {}) };
    }),
  ];
}

export function sitemapLocs(
  origin: string,
  homePage: string | null | undefined,
  data: Parameters<typeof sitemapEntries>[2],
): string[] {
  return sitemapEntries(origin, homePage, data).map((e) => e.loc);
}

// Dynamic sitemap: storefront + every active product, category, and published page. Slugs are
// URL-safe (a-z0-9-), so no XML escaping is needed.
export const GET: APIRoute = async ({ url, locals }) => {
  const origin = publicOrigin(url.origin, env.CANONICAL_ORIGIN);
  const total = await countProducts(env.DB);
  const products = total > 0 ? await listProducts(env.DB, total, 0) : [];
  const categories = categoriesWithProducts(await listCategories(env.DB));
  const pages = await listPublishedPages(env.DB);

  const entries = sitemapEntries(origin, locals.settings?.homePage, { categories, products, pages });

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map((e) => `  <url><loc>${e.loc}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`;

  return new Response(body, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': PUBLIC_CACHE_CONTROL,
    },
  });
};
