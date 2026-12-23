import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { localeFromCookie } from '../../../../features/i18n/locale';
import {
  listProductSnapshots,
  listCustomersAfterId,
  listOrderSnapshots,
  listUrlAliases,
  listMetafields,
} from '../../../../features/shopify/db';
import { listCategories } from '../../../../features/categories/db';
import { listPages } from '../../../../features/pages/db';
import { runReadinessCheck } from '../../../../features/shopify/checks';

export const prerender = false;

/**
 * GET /api/admin/shopify/readiness — run the Migration Readiness Check and
 * return the structured report (findings + computed score + counts).
 *
 * Read-only; no mutation. The readiness check is computed from real data,
 * not a constant. The admin auth gate in src/middleware.ts already protects
 * this route (every /api/admin/* is behind the admin session / Access JWT).
 */
export const GET: APIRoute = async ({ cookies }) => {
  const products = await pageAll(async (after, limit) =>
    listProductSnapshots(env.DB, after, limit),
  );
  const customers = await pageAll(async (after, limit) =>
    listCustomersAfterId(env.DB, after, limit),
  );
  const orders = await pageAll(async (after, limit) =>
    listOrderSnapshots(env.DB, after, limit),
  );
  const [aliases, categories, pages, metafields] = await Promise.all([
    listUrlAliases(env.DB),
    listCategories(env.DB),
    listPages(env.DB),
    listMetafields(env.DB),
  ]);

  // runReadinessCheck is pure and synchronous: the await was a no-op here.
  const report = runReadinessCheck({
    products,
    customers,
    orders,
    aliases,
    categoryCount: categories.length,
    metafields,
    locale: localeFromCookie(cookies.get('locale')?.value),
  });

  // Add counts the check engine doesn't compute (the admin UI needs them).
  const body = {
    ...report,
    counts: {
      ...report.counts,
      metafields: metafields.length,
      pages: pages.length,
      categories: categories.length,
    },
    // The "one-click full export" button in the UI posts here; the report never
    // stores it, it is always this relative path.
    export_endpoint: '/api/admin/shopify/export',
  };

  return new Response(JSON.stringify(body, null, 2), {
    headers: { 'content-type': 'application/json' },
  });
};

async function pageAll<T extends { id: number }>(
  fetch: (afterId: number, limit: number) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  let after = 0;
  for (;;) {
    const page = await fetch(after, 500);
    if (page.length === 0) break;
    out.push(...page);
    if (page.length < 500) break;
    after = page[page.length - 1].id;
  }
  return out;
}
