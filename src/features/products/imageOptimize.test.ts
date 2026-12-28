import { describe, expect, it } from 'vitest';
import { isAnimatedWebp, planOptimization } from './imageOptimize';

const MAX = 1600;

/** Minimal PNG header: signature + IHDR length/type + width/height. */
function pngHeader(width: number, height: number): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(b.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return b;
}

/** Minimal WebP VP8X header with canvas size, optionally animated. */
function webpHeader(width: number, height: number, animated = false): Uint8Array {
  const b = new Uint8Array(64);
  const put = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) b[offset + i] = text.charCodeAt(i);
  };
  put(0, 'RIFF');
  put(8, 'WEBP');
  put(12, 'VP8X');
  const w = width - 1;
  const h = height - 1;
  b[24] = w & 0xff;
  b[25] = (w >> 8) & 0xff;
  b[26] = (w >> 16) & 0xff;
  b[27] = h & 0xff;
  b[28] = (h >> 8) & 0xff;
  b[29] = (h >> 16) & 0xff;
  if (animated) put(30, 'ANIM');
  return b;
}

describe('planOptimization', () => {
  it('caps a wide PNG at maxWidth', () => {
    expect(planOptimization({ type: 'image/png' }, pngHeader(4032, 3024), MAX)).toEqual({
      optimize: true,
      width: MAX,
    });
  });

  it('format-converts a small PNG without upscaling', () => {
    expect(planOptimization({ type: 'image/png' }, pngHeader(800, 600), MAX)).toEqual({
      optimize: true,
      width: 800,
    });
  });

  it('passes GIF through untouched (animation)', () => {
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 4, 0, 3]);
    expect(planOptimization({ type: 'image/gif' }, gif, MAX)).toEqual({ optimize: false });
  });

  it('passes SVG and unknown types through', () => {
    expect(planOptimization({ type: 'image/svg+xml' }, new Uint8Array(32), MAX)).toEqual({
      optimize: false,
    });
    expect(planOptimization({ type: 'video/mp4' }, new Uint8Array(32), MAX)).toEqual({
      optimize: false,
    });
  });

  it('passes animated WebP through untouched', () => {
    expect(
      planOptimization({ type: 'image/webp' }, webpHeader(2400, 1800, true), MAX),
    ).toEqual({ optimize: false });
  });

  it('passes already-WebP at or under the cap through', () => {
    expect(planOptimization({ type: 'image/webp' }, webpHeader(1600, 1200), MAX)).toEqual({
      optimize: false,
    });
    expect(planOptimization({ type: 'image/webp' }, webpHeader(800, 600), MAX)).toEqual({
      optimize: false,
    });
  });

  it('downscales oversized still WebP', () => {
    expect(planOptimization({ type: 'image/webp' }, webpHeader(3200, 2400), MAX)).toEqual({
      optimize: true,
      width: MAX,
    });
  });

  it('requests the cap when dimensions are unparseable', () => {
    expect(planOptimization({ type: 'image/jpeg' }, new Uint8Array(32), MAX)).toEqual({
      optimize: true,
      width: MAX,
    });
  });
});

describe('isAnimatedWebp', () => {
  it('detects the ANIM chunk', () => {
    expect(isAnimatedWebp(webpHeader(100, 100, true))).toBe(true);
    expect(isAnimatedWebp(webpHeader(100, 100))).toBe(false);
  });

  it('rejects non-WebP bytes', () => {
    expect(isAnimatedWebp(pngHeader(100, 100))).toBe(false);
    expect(isAnimatedWebp(new Uint8Array(4))).toBe(false);
  });
});
