import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getConfig } from '../config';
import { getStoreSettings } from '../features/settings/db';
import { buildWebManifest } from '../features/pwa/manifest';
import { PUBLIC_CACHE_CONTROL } from '../features/cache/public';

export const prerender = false;

/**
 * Generated, not a static file: `name` must follow the runtime
 * storeName (admin Settings) so renaming the shop renames the
 * installed app. Middleware skips its document batch for this path,
 * so the one settings read happens here; a pre-migration database
 * falls back to the build-time name rather than 500ing an install.
 */
export const GET: APIRoute = async () => {
  let storeName = getConfig().storeName;
  try {
    storeName = (await getStoreSettings(env.DB)).storeName ?? storeName;
  } catch {
    // Settings table missing (first run) — build-time name stands.
  }
  return new Response(JSON.stringify(buildWebManifest(storeName)), {
    headers: {
      'content-type': 'application/manifest+json; charset=utf-8',
      'cache-control': PUBLIC_CACHE_CONTROL,
    },
  });
};
