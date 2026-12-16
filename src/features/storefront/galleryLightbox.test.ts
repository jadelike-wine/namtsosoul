import { describe, expect, it } from 'vitest';
import { wrapImageIndex } from './galleryLightbox';

describe('wrapImageIndex', () => {
  it('moves one step in either direction', () => {
    expect(wrapImageIndex(0, 1, 3)).toBe(1);
    expect(wrapImageIndex(1, 1, 3)).toBe(2);
    expect(wrapImageIndex(2, -1, 3)).toBe(1);
  });

  it('loops at both ends', () => {
    expect(wrapImageIndex(2, 1, 3)).toBe(0);
    expect(wrapImageIndex(0, -1, 3)).toBe(2);
  });

  it('normalizes an out-of-range starting index', () => {
    expect(wrapImageIndex(4, 0, 3)).toBe(1);
    expect(wrapImageIndex(-1, 0, 3)).toBe(2);
    expect(wrapImageIndex(-4, 1, 3)).toBe(0);
  });

  it('falls back to the first image for bad numbers or an empty gallery', () => {
    expect(wrapImageIndex(Number.NaN, 0, 3)).toBe(0);
    expect(wrapImageIndex(1, Number.NaN, 3)).toBe(1);
    expect(wrapImageIndex(0, 1, 0)).toBe(0);
    expect(wrapImageIndex(0, 1, Number.NaN)).toBe(0);
  });
});
