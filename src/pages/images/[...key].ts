import type { APIRoute } from 'astro';
import { getConfig } from '../../config';
import {
  imageFallbackUrl,
  isProxyableMediaType,
  isPublicImageKey,
} from '../../features/media/fallback';
import { getStorage } from '../../features/storage';

export const prerender = false;

const IMMUTABLE = 'public, max-age=31536000, immutable';
// A miss is briefly cacheable so a broken link (or a probe) doesn't hit R2
// on every view; keys are unique per upload, so a short window can't mask
// a later upload under the same key in practice.
const NOT_FOUND = () =>
  new Response('Not found', {
    status: 404,
    headers: {
      'cache-control': 'public, max-age=60',
      'x-content-type-options': 'nosniff',
    },
  });

// Serves product images from object storage (keys can contain slashes, hence the
// rest param). Keys are unique per upload, so responses are immutable.
//
// Cloudflare does NOT edge-cache Worker responses automatically, so without an
// explicit Cache API pass every request would re-fetch from R2 (the immutable
// header only helps the browser). We check caches.default first and store on a
// miss, so each colo fetches a given image from R2 once and serves the rest from
// the edge. `caches` is absent under `astro dev`, so the whole step is guarded.
//
// Bucket miss + IMAGE_FALLBACK_BASE_URL set (dev, whose catalog was copied
// from production while uploads land in the dev bucket): proxy the same key
// from the fallback origin so copied images keep rendering alongside new
// uploads. Unset in production — a miss there is a plain 404, as before.
export const GET: APIRoute = async ({ params, request, locals }) => {
  const key = params.key;
  // Prefix whitelist before the cache lookup: only the public media library
  // namespace is served. A private object that ever landed in this bucket
  // (export ZIPs once did) must 404 here even if an earlier version of this
  // route edge-cached it.
  if (!key || !isPublicImageKey(key)) return NOT_FOUND();

  // Absent under `astro dev`; src/env.d.ts merges Cloudflare's `.default` onto
  // the browser CacheStorage surface used by Astro's DOM types.
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) {
    const hit = await cache.match(request);
    if (hit) return hit;
  }

  const obj = await getStorage().get(key);
  let body: ReadableStream | null = obj?.body ?? null;
  let contentType = obj?.contentType ?? null;

  if (!obj) {
    const fallbackUrl = imageFallbackUrl(key, getConfig().images.fallbackBaseUrl);
    if (!fallbackUrl) return NOT_FOUND();
    let upstream: Response;
    try {
      // No request headers forwarded: the fallback origin is a public image
      // domain and must never see this deployment's cookies.
      upstream = await fetch(fallbackUrl, { signal: AbortSignal.timeout(15_000) });
    } catch {
      return NOT_FOUND();
    }
    contentType = upstream.headers.get('content-type');
    if (!upstream.ok || !upstream.body || !isProxyableMediaType(contentType)) {
      await upstream.body?.cancel().catch(() => undefined);
      return NOT_FOUND();
    }
    body = upstream.body;
  }

  const response = new Response(body, {
    headers: {
      'content-type': contentType ?? 'application/octet-stream',
      'cache-control': IMMUTABLE,
      // Stored objects are merchant uploads served from the store origin;
      // never let a browser sniff one into HTML/script.
      'x-content-type-options': 'nosniff',
    },
  });

  // Store without blocking the response; waitUntil keeps the put alive after we
  // return. Only reachable in the Workers runtime (cache + cfContext both present).
  if (cache && locals.cfContext) {
    locals.cfContext.waitUntil(cache.put(request, response.clone()));
  }
  return response;
};
