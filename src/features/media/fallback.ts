/**
 * Fallback origin for the Worker's /images route (config.images.fallbackBaseUrl,
 * from IMAGE_FALLBACK_BASE_URL).
 *
 * Why this exists: a non-production deployment (dev) has its own R2 bucket, so
 * images uploaded there only exist in that bucket — but its catalog was copied
 * from production, so older keys only exist in the production bucket. Pointing
 * IMAGE_BASE_URL at production (the old dev setup) rendered the copied catalog
 * and 404'd every new upload; pointing it at the deployment's own /images
 * route does the reverse. With a fallback base set, the route serves its own
 * bucket first and, on a miss, proxies the same key from the fallback origin
 * (production's image domain), so both generations render. Production leaves
 * the var unset and the route behaves exactly as before.
 *
 * The base comes from deployment config, never from the request, and the key
 * is rebuilt segment-by-segment under it — a crafted key cannot escape the
 * fallback origin or its path prefix (no SSRF surface beyond "fetch this
 * public image key from the configured origin").
 */
export function imageFallbackUrl(key: string, fallbackBaseUrl: string): string | null {
  if (!key || !fallbackBaseUrl) return null;
  const segments = key.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) return null;
  let base: URL;
  try {
    base = new URL(`${fallbackBaseUrl.replace(/\/+$/, '')}/`);
  } catch {
    return null;
  }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return null;
  const url = new URL(segments.map(encodeURIComponent).join('/'), base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return null;
  return url.href;
}

/** Only proxy media types the upload pipeline can store (see media/upload). */
export function isProxyableMediaType(contentType: string | null): boolean {
  if (!contentType) return false;
  const type = contentType.split(';', 1)[0].trim().toLowerCase();
  return (
    type === 'image/jpeg' ||
    type === 'image/png' ||
    type === 'image/webp' ||
    type === 'image/gif' ||
    type === 'image/avif' ||
    type === 'video/mp4'
  );
}

/**
 * Keys the public /images route may serve. The image bucket is public by
 * design, but it must only ever expose the public catalog image namespaces:
 * `media/` (media library uploads) and `products/` (seeded style/gallery
 * images, e.g. products/fortune-harmony/*.avif — image extensions only).
 * Anything else that lands in the bucket by mistake (a private export ZIP
 * once did) stays unreachable instead of downloadable by anyone who learns
 * the key. Traversal/empty segments are rejected so a crafted key cannot
 * normalize into a namespace from outside it.
 */
export function isPublicImageKey(key: string): boolean {
  if (key.includes('\\')) return false;
  if (!key.split('/').every((segment) => segment && segment !== '.' && segment !== '..')) {
    return false;
  }
  if (key.startsWith('media/')) return key.length > 'media/'.length;
  if (key.startsWith('products/')) {
    return /\.(?:jpg|jpeg|png|webp|gif|avif|mp4)$/i.test(key);
  }
  return false;
}
