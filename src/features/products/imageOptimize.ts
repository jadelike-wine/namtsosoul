import { env } from 'cloudflare:workers';
import { getConfig } from '../../config';
import { readImageDimensions } from '../media/dimensions';
import { getSetting } from '../settings/db';

/**
 * Downscale + recompress an uploaded image to WebP before it's stored, via
 * the Cloudflare Images binding. Controlled by config.images.optimizeOnUpload
 * (Admin → Settings toggle overrides):
 *
 *   - ON (default): transforms via the Cloudflare Images binding — free up
 *     to 5,000 unique transforms/mo shared with the cdn-cgi delivery
 *     transforms, then usage-billed (separate from the Workers plan; works
 *     on Workers Free). One transform per uploaded image. Runs in local
 *     dev too — miniflare's offline binding supports the width + format we
 *     use (verified); `wrangler dev --remote` uses the production
 *     transformer.
 *   - OFF, or no IMAGES binding declared: the original file is stored
 *     unchanged — $0, fully local. Production keeps this fallback until
 *     the binding is added to wrangler.jsonc at merge-to-main time.
 *
 * Stored originals are capped at config.images.maxWidth (1600) so the
 * widest delivery rungs (hero/zoom 1536w) are never upscaled, while
 * multi-MB camera PNGs stop landing in R2 at full size. The fallback (and
 * the try/catch) mean enabling it can never break an upload — if the
 * binding is missing or errors, you just store the original.
 */

/** Formats worth re-encoding. GIF is excluded: it is the animated format
 *  we accept, and a still WebP would silently drop the animation. SVG is
 *  rejected at validation, AVIF uploads aren't accepted either. */
const OPTIMIZABLE = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * Decide whether an upload should go through the transformer, and at what
 * width. Pure so the boundary cases are unit-testable without a binding.
 *
 *   - Animated WebP (ANIM chunk) passes through untouched, like GIF.
 *   - Already-WebP at or under the cap passes through: re-encoding would
 *     only lose quality for no size win worth a transform.
 *   - The requested width never exceeds the source width, so small images
 *     are format-converted but never upscaled. Unknown dimensions
 *     (unparseable header) request the cap — the transformer treats width
 *     as a maximum.
 */
export function planOptimization(
  file: { type: string },
  header: Uint8Array,
  maxWidth: number,
): { optimize: boolean; width?: number } {
  if (!OPTIMIZABLE.has(file.type)) return { optimize: false };
  if (file.type === 'image/webp' && isAnimatedWebp(header)) return { optimize: false };
  const dims = readImageDimensions(header);
  if (file.type === 'image/webp' && dims && dims.width <= maxWidth) {
    return { optimize: false };
  }
  return { optimize: true, width: dims ? Math.min(dims.width, maxWidth) : maxWidth };
}

/** Animated WebP carries an ANIM chunk after the VP8X header. The chunk
 *  sits within the first bytes; scan a bounded prefix for its FourCC. */
export function isAnimatedWebp(header: Uint8Array): boolean {
  const isRiffWebp =
    header.length >= 16 &&
    String.fromCharCode(...header.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...header.slice(8, 12)) === 'WEBP';
  if (!isRiffWebp) return false;
  const limit = Math.min(header.length - 4, 64);
  for (let i = 12; i <= limit; i++) {
    if (String.fromCharCode(...header.slice(i, i + 4)) === 'ANIM') return true;
  }
  return false;
}

export async function optimizeUpload(file: File): Promise<File> {
  const cfg = getConfig().images;
  // Settings → Features toggle (D1 `image_optimize`) wins over the build-time default.
  const override = await getSetting(env.DB, 'image_optimize');
  const optimize = override == null ? cfg.optimizeOnUpload : override === '1';
  // Feature off, or the IMAGES binding isn't declared → store as-is.
  if (!optimize || !env.IMAGES) return file;

  try {
    const header = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
    const plan = planOptimization(file, header, cfg.maxWidth);
    if (!plan.optimize) return file;
    const out = await env.IMAGES.input(file.stream())
      .transform({ width: plan.width })
      .output({ format: 'image/webp', quality: 82 });
    const buf = await out.response().arrayBuffer();
    // Never store a bigger file than the merchant uploaded (small PNGs and
    // already-tight JPEGs can grow under WebP q82).
    if (buf.byteLength === 0 || buf.byteLength >= file.size) return file;
    return new File([buf], 'optimized.webp', { type: 'image/webp' });
  } catch {
    return file; // transformation unavailable (e.g. local dev) — keep the original
  }
}
