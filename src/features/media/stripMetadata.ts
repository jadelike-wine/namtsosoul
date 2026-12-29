/**
 * Byte-level metadata stripping for uploaded images.
 *
 * The optimizer (Cloudflare Images) re-encodes to WebP and drops metadata
 * with it, but three paths store the original bytes: no IMAGES binding
 * (production until merge-to-main), formats that skip optimization (GIF,
 * animated/small WebP), and optimizer failure/growth fallback. A phone
 * JPEG stored that way carries EXIF GPS coordinates, device serial and
 * timestamps, and /images/* serves it publicly and immutably — the
 * merchant's home or warehouse location, downloadable by anyone.
 *
 * No decoder is needed to fix that: every format we accept keeps metadata
 * in length-prefixed segments/chunks that can be dropped by walking the
 * container. This runs in uploadMedia, the single owner of stored files,
 * so no caller can forget it.
 *
 * One tag survives: EXIF Orientation. Browsers rotate phone photos by it,
 * so dropping it wholesale would lay every portrait shot on its side on
 * exactly the no-binding path this protects. When the source orientation
 * is not 1, a minimal EXIF block carrying ONLY that tag replaces the
 * original (JPEG APP1 / WebP EXIF chunk).
 *
 * Tolerant like dimensions.ts: anything malformed returns the input
 * unchanged rather than corrupting the image or failing the upload. The
 * formats are magic-byte validated before this runs, so malformed here
 * means a crafted or truncated file the merchant chose to upload.
 */
export function stripImageMetadata(bytes: Uint8Array, type: string): Uint8Array {
  switch (type) {
    case 'image/jpeg':
      return stripJpeg(bytes) ?? bytes;
    case 'image/png':
      return stripPng(bytes) ?? bytes;
    case 'image/webp':
      return stripWebp(bytes) ?? bytes;
    case 'image/gif':
      return stripGif(bytes) ?? bytes;
    default:
      return bytes;
  }
}

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32be = (b: Uint8Array, i: number) =>
  ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u32le = (b: Uint8Array, i: number) =>
  (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const ascii = (b: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...b.slice(from, to));

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * Orientation (tag 0x0112) from a TIFF block — the payload after JPEG's
 * "Exif\0\0" or a WebP EXIF chunk verbatim. Null when absent/unparseable.
 */
function exifOrientation(tiff: Uint8Array): number | null {
  if (tiff.length < 8) return null;
  const little = ascii(tiff, 0, 2) === 'II';
  if (!little && ascii(tiff, 0, 2) !== 'MM') return null;
  const u16 = (i: number) => (little ? tiff[i] | (tiff[i + 1] << 8) : u16be(tiff, i));
  const u32 = (i: number) => (little ? u32le(tiff, i) : u32be(tiff, i));
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return null;
  const count = u16(ifd);
  for (let n = 0; n < count; n++) {
    const entry = ifd + 2 + n * 12;
    if (entry + 12 > tiff.length) return null;
    // SHORT (3), count 1: the value sits in the first two bytes of the
    // 4-byte value field, in file byte order.
    if (u16(entry) === 0x0112 && u16(entry + 2) === 3 && u32(entry + 4) === 1) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** Minimal little-endian TIFF: IFD0 with the single Orientation entry. */
function minimalExifTiff(orientation: number): Uint8Array {
  const tiff = new Uint8Array(26);
  const view = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49], 0); // II
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true); // IFD0 right after the header
  view.setUint16(8, 1, true); // one entry
  view.setUint16(10, 0x0112, true);
  view.setUint16(12, 3, true); // SHORT
  view.setUint32(14, 1, true);
  view.setUint16(18, orientation, true);
  view.setUint32(22, 0, true); // no next IFD
  return tiff;
}

/**
 * JPEG: walk the marker chain to SOS, dropping APP1 (EXIF/XMP), APP13
 * (Photoshop IRB) and COM segments; entropy data after SOS is copied
 * verbatim (it may contain 0xFF bytes that are not markers). APP0 (JFIF),
 * APP2 (ICC) and APP14 (Adobe color transform) stay — rendering needs
 * them and they carry no location or device data.
 */
function stripJpeg(b: Uint8Array): Uint8Array | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts: Uint8Array[] = [b.slice(0, 2)];
  let orientation: number | null = null;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    // Skip 0xFF fill bytes before the marker code.
    let markerAt = i + 1;
    while (markerAt < b.length && b[markerAt] === 0xff) markerAt++;
    if (markerAt >= b.length) return null;
    const marker = b[markerAt];
    if (marker === 0xda) {
      // SOS: header + entropy-coded data to EOF, untouched. The minimal
      // EXIF (if any) goes before it, with the other header segments.
      if (orientation !== null && orientation !== 1) {
        const tiff = minimalExifTiff(orientation);
        const segment = new Uint8Array(4 + 6 + tiff.length);
        segment.set([0xff, 0xe1], 0);
        new DataView(segment.buffer).setUint16(2, 2 + 6 + tiff.length);
        segment.set([...'Exif\0\0'].map((c) => c.charCodeAt(0)), 4);
        segment.set(tiff, 10);
        parts.push(segment);
      }
      parts.push(b.slice(i));
      return concat(parts);
    }
    if (marker === 0xd9) return null; // EOI before SOS: no image data
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      parts.push(b.slice(i, markerAt + 1));
      i = markerAt + 1;
      continue;
    }
    if (markerAt + 3 > b.length) return null;
    const length = u16be(b, markerAt + 1); // includes its own two bytes
    if (length < 2 || markerAt + 1 + length > b.length) return null;
    const segment = b.slice(i, markerAt + 1 + length);
    const payload = b.slice(markerAt + 3, markerAt + 1 + length);
    if (marker === 0xe1) {
      if (ascii(payload, 0, 6) === 'Exif\0\0') {
        orientation ??= exifOrientation(payload.slice(6));
      }
      // APP1 (EXIF or XMP) never survives as-is.
    } else if (marker !== 0xed && marker !== 0xfe) {
      parts.push(segment);
    }
    i = markerAt + 1 + length;
  }
  return null;
}

/**
 * PNG: drop the text/time/EXIF chunks. Everything else (IHDR, PLTE,
 * IDAT, iCCP, gAMA, …) is copied with its original CRC.
 */
const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
function stripPng(b: Uint8Array): Uint8Array | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 8 || !signature.every((v, n) => b[n] === v)) return null;
  const parts: Uint8Array[] = [b.slice(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const length = u32be(b, i);
    const type = ascii(b, i + 4, i + 8);
    const end = i + 12 + length;
    if (end > b.length) return null;
    if (!PNG_DROP.has(type)) parts.push(b.slice(i, end));
    i = end;
    if (type === 'IEND') return i === b.length ? concat(parts) : null;
  }
  return null;
}

/**
 * WebP: drop/replace the EXIF chunk and drop XMP, fixing the RIFF size
 * and the VP8X feature flags to match what remains.
 */
function stripWebp(b: Uint8Array): Uint8Array | null {
  if (b.length < 12 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 12) !== 'WEBP') return null;
  const parts: Uint8Array[] = [];
  let orientation: number | null = null;
  let i = 12;
  while (i + 8 <= b.length) {
    const type = ascii(b, i, i + 4);
    const length = u32le(b, i + 4);
    const end = i + 8 + length + (length % 2);
    if (end > b.length) return null;
    if (type === 'EXIF') {
      orientation ??= exifOrientation(b.slice(i + 8, i + 8 + length));
    } else if (type !== 'XMP ') {
      parts.push(b.slice(i, end));
    }
    i = end;
  }
  if (i !== b.length) return null;
  const keepExif = orientation !== null && orientation !== 1;
  if (keepExif) {
    const tiff = minimalExifTiff(orientation as number);
    const chunk = new Uint8Array(8 + tiff.length);
    chunk.set([...'EXIF'].map((c) => c.charCodeAt(0)), 0);
    new DataView(chunk.buffer).setUint32(4, tiff.length, true);
    chunk.set(tiff, 8);
    parts.push(chunk);
  }
  const body = concat(parts);
  // VP8X flags (first chunk, flags byte at body offset 8): clear XMP
  // (0x04) always, EXIF (0x08) unless the minimal block replaced it.
  if (body.length >= 18 && ascii(body, 0, 4) === 'VP8X') {
    body[8] &= ~0x04;
    if (!keepExif) body[8] &= ~0x08;
  }
  const out = new Uint8Array(12 + body.length);
  out.set(b.slice(0, 12), 0);
  new DataView(out.buffer).setUint32(4, 4 + body.length, true);
  out.set(body, 12);
  return out;
}

/**
 * GIF: drop comment, plain-text and XMP application extensions. Graphic
 * control (timing/transparency) and NETSCAPE looping stay — animation
 * depends on them.
 */
function stripGif(b: Uint8Array): Uint8Array | null {
  if (b.length < 13 || (ascii(b, 0, 6) !== 'GIF87a' && ascii(b, 0, 6) !== 'GIF89a')) {
    return null;
  }
  // Header + logical screen descriptor + optional global color table.
  let i = 13;
  if (b[10] & 0x80) i += 3 * 2 ** ((b[10] & 0x07) + 1);
  if (i > b.length) return null;
  const parts: Uint8Array[] = [b.slice(0, i)];

  const subBlocksEnd = (from: number): number | null => {
    let at = from;
    while (at < b.length) {
      const size = b[at];
      at += 1 + size;
      if (size === 0) return at <= b.length ? at : null;
    }
    return null;
  };

  while (i < b.length) {
    const introducer = b[i];
    if (introducer === 0x3b) {
      parts.push(b.slice(i, i + 1));
      return i + 1 === b.length ? concat(parts) : null;
    }
    if (introducer === 0x21) {
      if (i + 2 > b.length) return null;
      const label = b[i + 1];
      const end = subBlocksEnd(i + 2);
      if (end === null) return null;
      const isXmp =
        label === 0xff && b[i + 2] === 11 && ascii(b, i + 3, i + 14) === 'XMP DataXMP';
      if (label !== 0xfe && label !== 0x01 && !isXmp) parts.push(b.slice(i, end));
      i = end;
      continue;
    }
    if (introducer === 0x2c) {
      if (i + 10 > b.length) return null;
      let at = i + 10;
      if (b[i + 9] & 0x80) at += 3 * 2 ** ((b[i + 9] & 0x07) + 1);
      if (at >= b.length) return null;
      const end = subBlocksEnd(at + 1); // +1: LZW minimum code size
      if (end === null) return null;
      parts.push(b.slice(i, end));
      i = end;
      continue;
    }
    return null;
  }
  return null;
}
