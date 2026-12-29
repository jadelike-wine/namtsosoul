import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getConfig } from '../../../../config';
import { getStoreSettings } from '../../../../features/settings/db';
import { getFileStorage } from '../../../../features/storage';
import { createExportService } from '../../../../features/shopify/export';
import { publicOrigin } from '../../../../features/http/origin';

export const prerender = false;

/**
 * POST /api/admin/shopify/export — build the full migration package, store
 * the ZIP in private R2, and return a short-lived signed download URL plus
 * the audit-job reference.
 *
 * Auth: the admin gate in src/middleware.ts protects /api/admin/* (admin
 * session or verified Cloudflare Access JWT). The audit row records the
 * actor as the admin email when an Access JWT is present, else 'admin'.
 *
 * The download link is HMAC-signed and expires (15 min) — see export.ts.
 * The ZIP itself is never exposed at a public URL.
 */
export const POST: APIRoute = async ({ locals, url }) => {
  const cfg = getConfig();
  const settings = await getStoreSettings(env.DB);
  const actor =
    locals.adminEmail ??
    (settings.storeName ? `${settings.storeName}-admin` : 'admin');

  // The image base: when IMAGE_BASE_URL is configured it is an R2 custom
  // domain / CDN that serves media keys at its root (see features/media/url.ts),
  // so the base is used as-is. Without it, the only way a key resolves is the
  // Worker's own /images/<key> route — the origin ALONE would build
  // https://host/<key>, which is a 404 for every product image Shopify fetches.
  const origin = publicOrigin(url.origin, env.CANONICAL_ORIGIN);
  const imageBaseUrl = cfg.images.baseUrl || `${origin}/images`;

  const service = createExportService({
    db: env.DB,
    storage: getFileStorage(),
    authSecret: env.AUTH_SECRET ?? '',
    actor,
    storeName: settings.storeName ?? cfg.storeName,
    currency: cfg.currency,
    imageBaseUrl,
    linkTtlSeconds: 900,
  });

  try {
    const result = await service.build();
    return new Response(JSON.stringify(result), {
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    console.error('Shopify export failed:', err);
    const message = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }
};
