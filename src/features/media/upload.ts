import type { D1Database } from '@cloudflare/workers-types';
import type { StorageProvider } from '../storage';
// Explicit .ts: test/integration/media.mjs loads this module through Node's type
// stripping, which does not resolve extensionless relative imports.
import { createMediaRecord, type Media } from './db.ts';
import { readImageDimensions } from './dimensions.ts';
import { stripImageMetadata } from './stripMetadata.ts';

export const PRODUCT_VIDEO_MIME = 'video/mp4';
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

export async function validateProductVideo(file: File): Promise<string | null> {
  if (file.size > MAX_VIDEO_BYTES) return 'Video must be 25 MB or smaller.';
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  return header.length === 12 && String.fromCharCode(...header.slice(4, 8)) === 'ftyp'
    ? null
    : 'Choose a valid MP4 video.';
}

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Files per upload request. Each file is capped at 5 MB, but the batch was
 * unbounded and formData holds it all in memory — one multi-select of a
 * whole camera roll could exhaust the Worker. Every upload route enforces
 * this before storing anything.
 */
export const MAX_UPLOAD_FILES = 20;

/**
 * SVG is deliberately absent: uploaded objects are served from the store's own
 * origin, and an SVG is a script-execution vector there.
 */
const ALLOWED = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

/**
 * Magic bytes per allowed type. The declared MIME type is caller-controlled,
 * so a renamed script/HTML file would otherwise be stored and served from the
 * store origin under an image content type. Same approach as the MP4 ftyp
 * check above.
 */
function matchesMagic(type: string, head: Uint8Array): boolean {
  const ascii = (from: number, to: number) => String.fromCharCode(...head.slice(from, to));
  switch (type) {
    case 'image/jpeg':
      return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case 'image/png':
      return (
        head.length >= 8 &&
        [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => head[i] === b)
      );
    case 'image/gif':
      return head.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a');
    case 'image/webp':
      return head.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    default:
      return false;
  }
}

/** Returns a user-facing error string if the upload is invalid, else null. */
export async function validateUpload(file: File): Promise<string | null> {
  if (!ALLOWED.has(file.type)) {
    return 'Image must be JPEG, PNG, WebP, or GIF.';
  }
  if (file.size > MAX_BYTES) {
    return 'Image must be 5 MB or smaller.';
  }
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (!matchesMagic(file.type, head)) {
    return 'That file is not a valid image of its declared type.';
  }
  return null;
}

/**
 * Immutable per-upload key. Never reuse one: /images/* is served immutable.
 *
 * Twenty hex characters, not a UUID, because Cloudflare's observability pipeline
 * redacts any run of ID characters in a request URL that reads like a
 * credential: 32 or more hex digits, or 21+ characters mixing upper, lower and
 * digits. A UUID is 32 hex digits (the dashes count as separators, not breaks),
 * so every image request logged as `GET /images/media/REDACTED.webp` and there
 * was no way to tell which file a 404 or a slow response belonged to. Twenty
 * characters sits below both thresholds and cannot match either rule.
 *
 * 10 random bytes rather than a truncated UUID: a v4 UUID spends 6 of its bits
 * on the version and variant fields, so its first 20 hex characters carry 74
 * bits. Asking for the bytes directly gives the full 80 and skips unpicking the
 * dashes. Image keys are public and non-secret, but they should still be
 * unguessable enough that an unpublished product's image cannot be enumerated.
 *
 * Keep this at 20 or fewer characters. Anything longer risks tripping the
 * redaction rule again, and objects already written keep their old keys, so the
 * fix is never retroactive.
 */
export function mediaKeyFor(file: File): string {
  const ext = file.type === PRODUCT_VIDEO_MIME ? 'mp4' : (ALLOWED.get(file.type) ?? 'bin');
  const id = crypto.getRandomValues(new Uint8Array(10));
  return `media/${[...id].map((b) => b.toString(16).padStart(2, '0')).join('')}.${ext}`;
}

/**
 * Store a (pre-validated) file and record it in the library.
 *
 * The object is written before the row so a failure never leaves a row pointing
 * at a missing object — the reverse order would show a broken image everywhere
 * the media was used. If the insert then fails we delete the object we just
 * wrote, so the failure costs an orphan at worst. `originalName` is passed in
 * because the optimizer replaces the File and its name.
 */
export async function uploadMedia(
  db: D1Database,
  storage: StorageProvider,
  file: File,
  originalName: string,
): Promise<Media> {
  const key = mediaKeyFor(file);
  // One read of the bytes, used for both the upload and the header parse. `file`
  // is already the OPTIMIZED file — every caller passes optimizeUpload(file) —
  // so these dimensions describe the object actually stored, not the original.
  // Strip EXIF/text metadata here, at the single storage owner: the
  // optimizer re-encode drops it, but the no-binding / skipped-format /
  // fallback paths store originals, and a phone photo's GPS must not ride
  // along into a publicly served immutable object. Video passes through
  // (stripImageMetadata only knows the four image types).
  const bytes = stripImageMetadata(new Uint8Array(await file.arrayBuffer()), file.type);
  const buffer = new Uint8Array(bytes).buffer;
  await storage.put(key, buffer, file.type);
  const dimensions = readImageDimensions(bytes);
  try {
    return await createMediaRecord(db, {
      image_key: key,
      original_name: originalName,
      mime_type: file.type,
      size_bytes: bytes.byteLength,
      width: dimensions?.width ?? null,
      height: dimensions?.height ?? null,
    });
  } catch (err) {
    try {
      await storage.delete(key);
    } catch (cleanupErr) {
      // The row never existed, so nothing references this object; log the key
      // so it can be swept manually rather than failing the request twice.
      console.error(
        JSON.stringify({
          event: 'media_orphan_after_failed_insert',
          key,
          message: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
        }),
      );
    }
    throw err;
  }
}
