import { describe, it, expect } from 'vitest';
import { stripImageMetadata } from './stripMetadata';

const bytes = (...parts: Array<number[] | string>) =>
  new Uint8Array(
    parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)),
  );
const text = (b: Uint8Array) => String.fromCharCode(...b);

/** TIFF with GPS-ish filler plus an Orientation entry, little-endian. */
function tiffWithOrientation(orientation: number): Uint8Array {
  const tiff = new Uint8Array(8 + 2 + 24 + 4);
  const view = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49], 0);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, 2, true);
  // Make (0x010F) ASCII "GPS-SECRET" — stands in for device/location tags.
  view.setUint16(10, 0x010f, true);
  view.setUint16(12, 2, true);
  view.setUint32(14, 11, true);
  view.setUint32(18, 0, true);
  view.setUint16(22, 0x0112, true);
  view.setUint16(24, 3, true);
  view.setUint32(26, 1, true);
  view.setUint16(30, orientation, true);
  return tiff;
}

function jpegSegment(marker: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.length);
  out.set([0xff, marker], 0);
  new DataView(out.buffer).setUint16(2, payload.length + 2);
  out.set(payload, 4);
  return out;
}

const SOS_AND_DATA = bytes([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00], [
  0x11, 0xff, 0x00, 0x22, 0xff, 0xd9,
]);

describe('stripImageMetadata jpeg', () => {
  it('drops EXIF/XMP/COM, keeps JFIF and entropy data verbatim', () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8,
      ...jpegSegment(0xe0, bytes('JFIF\0')),
      ...jpegSegment(0xe1, bytes('Exif\0\0', [...tiffWithOrientation(1)])),
      ...jpegSegment(0xe1, bytes('http://ns.adobe.com/xap/1.0/\0<x/>')),
      ...jpegSegment(0xfe, bytes('shot at home')),
      ...SOS_AND_DATA,
    ]);
    const out = stripImageMetadata(jpeg, 'image/jpeg');
    expect(text(out)).toContain('JFIF');
    expect(text(out)).not.toContain('Exif');
    expect(text(out)).not.toContain('xap');
    expect(text(out)).not.toContain('shot at home');
    expect([...out.slice(-SOS_AND_DATA.length)]).toEqual([...SOS_AND_DATA]);
  });

  it('preserves a non-1 orientation as the only EXIF tag', () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8,
      ...jpegSegment(0xe1, bytes('Exif\0\0', [...tiffWithOrientation(6)])),
      ...SOS_AND_DATA,
    ]);
    const out = stripImageMetadata(jpeg, 'image/jpeg');
    // Minimal block: APP1 + "Exif\0\0" + 26-byte TIFF, then SOS.
    expect(out.length).toBe(2 + 4 + 6 + 26 + SOS_AND_DATA.length);
    expect(text(out)).toContain('Exif');
    // Orientation value 6 in the single entry; no other tags ride along.
    expect(out[2 + 4 + 6 + 18]).toBe(6);
    expect(out[2 + 4 + 6 + 8]).toBe(1); // entry count
  });

  it('returns malformed input unchanged', () => {
    const bad = bytes([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 0x00]);
    expect(stripImageMetadata(bad, 'image/jpeg')).toEqual(bad);
  });
});

function pngChunk(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + payload.length);
  new DataView(out.buffer).setUint32(0, payload.length);
  out.set(bytes(type), 4);
  out.set(payload, 8);
  return out; // CRC left zero: the stripper copies, never validates
}

describe('stripImageMetadata png', () => {
  it('drops text/time/EXIF chunks, keeps image chunks', () => {
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ...pngChunk('IHDR', new Uint8Array(13)),
      ...pngChunk('tEXt', bytes('GPS\0secret')),
      ...pngChunk('eXIf', tiffWithOrientation(6)),
      ...pngChunk('tIME', new Uint8Array(7)),
      ...pngChunk('IDAT', bytes([1, 2, 3])),
      ...pngChunk('IEND', new Uint8Array(0)),
    ]);
    const out = stripImageMetadata(png, 'image/png');
    expect(text(out)).toContain('IHDR');
    expect(text(out)).toContain('IDAT');
    expect(text(out)).not.toContain('secret');
    expect(text(out)).not.toContain('eXIf');
    expect(text(out)).not.toContain('tIME');
  });
});

function webpChunk(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length + (payload.length % 2));
  out.set(bytes(type), 0);
  new DataView(out.buffer).setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

describe('stripImageMetadata webp', () => {
  it('drops XMP, replaces EXIF with orientation-only, fixes flags and size', () => {
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x0c; // EXIF | XMP flags
    const body = new Uint8Array([
      ...webpChunk('VP8X', vp8x),
      ...webpChunk('VP8 ', bytes([1, 2, 3, 4])),
      ...webpChunk('EXIF', tiffWithOrientation(8)),
      ...webpChunk('XMP ', bytes('<x/>')),
    ]);
    const webp = new Uint8Array(12 + body.length);
    webp.set(bytes('RIFF'), 0);
    new DataView(webp.buffer).setUint32(4, 4 + body.length, true);
    webp.set(bytes('WEBP'), 8);
    webp.set(body, 12);

    const out = stripImageMetadata(webp, 'image/webp');
    expect(text(out)).not.toContain('XMP ');
    expect(text(out)).toContain('EXIF');
    expect(out[20] & 0x04).toBe(0); // XMP flag cleared
    expect(out[20] & 0x08).toBe(0x08); // EXIF flag kept for minimal block
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
  });

  it('clears the EXIF flag when orientation is 1', () => {
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x08;
    const body = new Uint8Array([
      ...webpChunk('VP8X', vp8x),
      ...webpChunk('EXIF', tiffWithOrientation(1)),
    ]);
    const webp = new Uint8Array(12 + body.length);
    webp.set(bytes('RIFF'), 0);
    webp.set(bytes('WEBP'), 8);
    webp.set(body, 12);
    const out = stripImageMetadata(webp, 'image/webp');
    expect(text(out)).not.toContain('EXIF');
    expect(out[20] & 0x08).toBe(0);
  });
});

describe('stripImageMetadata gif', () => {
  it('drops comment extensions, keeps graphic control and image data', () => {
    const gif = bytes(
      'GIF89a',
      [1, 0, 1, 0, 0x00, 0, 0], // LSD, no global color table
      [0x21, 0xf9, 4, 0, 10, 0, 0, 0], // graphic control
      [0x21, 0xfe, 6],
      'secret',
      [0],
      [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x00], // image descriptor
      [2, 2, 0x44, 0x01, 0], // LZW min code + sub-block + terminator
      [0x3b],
    );
    const out = stripImageMetadata(gif, 'image/gif');
    expect(text(out)).not.toContain('secret');
    expect(out).toContain(0xf9);
    expect(out[out.length - 1]).toBe(0x3b);
  });
});

describe('stripImageMetadata passthrough', () => {
  it('leaves non-image types untouched', () => {
    const mp4 = bytes([0, 0, 0, 24], 'ftyp');
    expect(stripImageMetadata(mp4, 'video/mp4')).toEqual(mp4);
  });
});
