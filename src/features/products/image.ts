import { mediaUrl } from '../media/url';
import { validateUpload } from '../media/upload';

export type ImageDelivery = 'original' | 'cloudflare' | 'cloudflare-home';
export type ProductImageUsage =
  | 'card'
  | 'related-card'
  | 'detail'
  | 'thumbnail'
  | 'zoom'
  | 'home-hero'
  | 'drops-large'
  | 'drops-thumbnail';

export const PRODUCT_IMAGE_WIDTHS = [128, 384, 768, 1024] as const;

const USAGE_DEFAULTS: Record<
  ProductImageUsage,
  { fallbackWidth?: number; sizes: string; widths?: readonly number[] }
> = {
  card: {
    fallbackWidth: 384,
    sizes: '(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 384px',
  },
  // Same ladder as `card` on purpose: the related rail reuses the exact
  // transform URLs a catalog card would emit, so it adds no unique
  // transformations beyond the widths already counted for that image.
  'related-card': {
    fallbackWidth: 384,
    sizes: '(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 384px',
  },
  detail: {
    fallbackWidth: 768,
    sizes: '(max-width: 768px) 100vw, 50vw',
  },
  thumbnail: {
    fallbackWidth: 128,
    sizes: '128px',
  },
  // Full-screen viewer: capped at 1536w instead of the multi-MB original.
  // The browser only requests it after the shopper opens the viewer.
  zoom: {
    fallbackWidth: 1536,
    widths: [768, 1024, 1536],
    sizes: '100vw',
  },
  // The banner/carousel hero really is full-bleed (inset: 0, no container
  // cap), so sizes=100vw is the layout truth — tightening it would upscale
  // and blur. The saving is in the ladder instead: intermediate rungs stop
  // the browser overshooting to the next size up (a 1280px desktop or a
  // 390px DPR-2 phone previously fetched 1536w/1024w). The 1536w top rung
  // stays for wide/retina viewports. Split-hero callers pass their own
  // capped sizes and simply never select the upper rungs.
  'home-hero': {
    fallbackWidth: 768,
    widths: [384, 512, 640, 768, 896, 1024, 1280, 1536],
    sizes: '100vw',
  },
  'drops-large': {
    widths: [224, 384, 512, 768, 1024, 1536],
    sizes: '100vw',
  },
  'drops-thumbnail': {
    widths: [128, 224, 384, 512, 768],
    sizes: '224px',
  },
};

export interface ProductImageSources {
  src: string;
  srcset?: string;
  sizes?: string;
}

/**
 * Deployment-level kill switch for on-demand transforms. A non-production
 * deployment whose image origin is not in the zone's Transformations
 * allowed-origins list gets 403 (ERROR 9401) for every /cdn-cgi/image/ URL,
 * and `onerror=redirect` does not fall back for that error — so the stored
 * delivery mode is overridden to originals there (config.images.
 * transformsEnabled, IMAGE_TRANSFORMS_ENABLED=false) and pages serve the
 * /images/media/ originals directly. Production leaves it enabled.
 */
export function effectiveImageDelivery(
  delivery: ImageDelivery,
  transformsEnabled: boolean,
): ImageDelivery {
  return transformsEnabled ? delivery : 'original';
}

export function onDemandImageDeliveryAvailable(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    return url.protocol === 'https:' && !!url.hostname;
  } catch {
    return false;
  }
}

/**
 * Public URL for a product's image — the R2-served object, or the shared
 * placeholder when the product has none. Single source of truth for the
 * image/placeholder fallback, used by both the storefront and the Stripe line
 * items.
 *
 * With `baseUrl` set (config.images.baseUrl, from IMAGE_BASE_URL — e.g. an R2
 * custom domain) it returns an absolute URL that bypasses the Worker's /images
 * route; otherwise a root-relative `/images/...` path (prefix with the origin
 * for an absolute URL where one is required, e.g. Stripe/email).
 */
export function productImageUrl(imageKey: string | null, baseUrl = ''): string {
  if (!imageKey) return '/placeholder.png';
  return mediaUrl(imageKey, baseUrl);
}

/**
 * Object-key prefix eligible for on-demand transformation. Every upload lives
 * under `media/` since the media library shipped; keys outside it are served as
 * originals.
 */
const TRANSFORMABLE_KEY = /^media\/[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** Shared by the storefront srcset and the upload pre-warm — one string, so the
 *  pre-warmed cache entries are byte-identical to the URLs pages emit. */
const TRANSFORM_OPTIONS = 'fit=scale-down,format=auto,quality=82,onerror=redirect';

function versionedTransformSource(imageKey: string, baseUrl: string): string | null {
  // On-demand transforms require a public absolute source. Keep transformation
  // requests scoped to the store's own image prefixes on the configured origin;
  // malformed or out-of-prefix keys simply retain original delivery.
  if (!TRANSFORMABLE_KEY.test(imageKey)) return null;
  if (imageKey.split('/').some((segment) => segment === '.' || segment === '..')) return null;
  try {
    const base = new URL(`${baseUrl.replace(/\/+$/, '')}/`);
    if (base.protocol !== 'https:' && base.protocol !== 'http:') return null;
    const source = new URL(imageKey, base);
    if (source.origin !== base.origin || !source.pathname.startsWith(base.pathname)) return null;
    // No cache-busting parameter: every key is unique per upload, so a given
    // source URL can never serve different bytes.
    return source.href;
  } catch {
    return null;
  }
}

function transformPrefix(transformOrigin = ''): string | null {
  if (!transformOrigin) return '/cdn-cgi/image/';
  try {
    const origin = new URL(transformOrigin);
    if (origin.protocol !== 'https:' && origin.protocol !== 'http:') return null;
    return `${origin.origin}/cdn-cgi/image/`;
  } catch {
    return null;
  }
}

function transformedUrl(
  source: string,
  options: string,
  transformOrigin = '',
): string | null {
  const prefix = transformPrefix(transformOrigin);
  return prefix ? `${prefix}${options}/${source}` : null;
}

/**
 * Responsive product-image attributes. Original delivery is byte-for-byte the
 * existing behavior. Cloudflare delivery uses a fixed, bounded width ladder and
 * format negotiation; the browser requests only the candidate it needs.
 */
export function productImageSources(
  imageKey: string | null,
  options: {
    baseUrl?: string;
    delivery?: ImageDelivery;
    usage?: ProductImageUsage;
    sizes?: string;
    transformOrigin?: string;
  } = {},
): ProductImageSources {
  const baseUrl = options.baseUrl ?? '';
  const original = productImageUrl(imageKey, baseUrl);
  const usage = options.usage ?? 'card';
  // The scoped mode (`cloudflare-home`, kept as the stored value) transforms
  // the homepage slots, the whole product page — gallery, thumbnails,
  // add-on/story images, the related rail, and the zoom viewer — and the
  // catalog/category/search cards. Cards add no unique transformations:
  // they reuse the exact shared width ladder (and URLs) that detail,
  // thumbnail, related-card, and the upload pre-warm already generate, so
  // the per-image transform count is unchanged while a catalog page stops
  // downloading multi-MB originals for every card below the first.
  const isScopedSlot =
    usage === 'card' ||
    usage === 'home-hero' ||
    usage === 'drops-large' ||
    usage === 'drops-thumbnail' ||
    usage === 'detail' ||
    usage === 'thumbnail' ||
    usage === 'related-card' ||
    usage === 'zoom';
  const resizes =
    options.delivery === 'cloudflare' || (isScopedSlot && options.delivery === 'cloudflare-home');
  if (!imageKey || !resizes || !baseUrl) {
    return { src: original };
  }

  // Cloudflare Images Free can't decode AVIF input. Avoid a redirect when an
  // existing AVIF is already available at the original URL.
  if (isScopedSlot && /\.avif$/i.test(imageKey)) return { src: original };

  const source = versionedTransformSource(imageKey, baseUrl);
  if (!source) return { src: original };

  const defaults = USAGE_DEFAULTS[usage];
  const candidates = (defaults.widths ?? PRODUCT_IMAGE_WIDTHS).flatMap((width) => {
    const url = transformedUrl(
      source,
      `width=${width},${TRANSFORM_OPTIONS}`,
      options.transformOrigin,
    );
    return url ? [`${url} ${width}w`] : [];
  });
  if (candidates.length === 0) return { src: original };
  const fallback = defaults.fallbackWidth
    ? transformedUrl(source, `width=${defaults.fallbackWidth},${TRANSFORM_OPTIONS}`, options.transformOrigin)
    : null;

  return {
    src: fallback ?? original,
    srcset: candidates.join(', '),
    sizes: options.sizes ?? defaults.sizes,
  };
}

/**
 * Pre-generate a fresh upload's responsive ladder so the first shopper gets
 * cache hits instead of cold transforms — a cold AVIF encode measured ~2.4s
 * per variant in production, and a catalog page requests several at once.
 *
 * Fetches every srcset width in the two modern Accept buckets (avif, webp) so
 * both encodings exist; `format=auto` varies its cache on Accept. Failures are
 * harmless — an unwarmed variant just falls back to a cold transform later —
 * so results are logged, never thrown. Callers run this via waitUntil.
 *
 * Warms the cache of whichever colo serves the admin's upload; with zone
 * Tiered Cache that spreads further. Bills as 4 unique transformations per
 * image (one per width — format=auto's AVIF/WebP outputs count once, per
 * Images pricing) against the 5,000/month free tier.
 */
export async function prewarmImageTransforms(
  imageKey: string,
  baseUrl: string,
  transformOrigin: string,
): Promise<void> {
  const source = versionedTransformSource(imageKey, baseUrl);
  if (!source) return;
  const results = await Promise.allSettled(
    PRODUCT_IMAGE_WIDTHS.flatMap((width) => {
      const url = transformedUrl(source, `width=${width},${TRANSFORM_OPTIONS}`, transformOrigin);
      if (!url) return [];
      return ['image/avif,image/webp,image/apng,*/*', 'image/webp,*/*'].map((accept) =>
        fetch(url, {
          headers: { accept },
          // A wedged resize must not pin the background task to its 30s bound.
          signal: AbortSignal.timeout(15_000),
        }).then((res) => {
          // Drain so the edge caches the full body, not an abandoned stream.
          return res.ok ? res.arrayBuffer().then(() => undefined) : undefined;
        }),
      );
    }),
  );
  const failed = results.filter((r) => r.status === 'rejected').length;
  if (failed > 0) {
    console.error(
      JSON.stringify({ event: 'image_prewarm_incomplete', key: imageKey, failed }),
    );
  }
}

/** Fixed-size JPEG thumbnail for email clients, using the same original fallback. */
export function productEmailImageUrl(
  imageKey: string | null,
  siteOrigin: string,
  baseUrl = '',
  delivery: ImageDelivery = 'original',
): string {
  const original = new URL(productImageUrl(imageKey, baseUrl), siteOrigin).href;
  if (!imageKey || delivery !== 'cloudflare' || !baseUrl) return original;
  const source = versionedTransformSource(imageKey, baseUrl);
  if (!source) return original;
  return (
    transformedUrl(
      source,
      'width=96,height=96,fit=cover,format=jpeg,quality=80,onerror=redirect',
      siteOrigin,
    ) ?? original
  );
}

/**
 * Upload validation now lives in the shared media feature — the rules are about
 * stored files, not about products. Re-exported so existing product call sites
 * and tests keep one import.
 */
export const validateImage = validateUpload;
