import { describe, expect, it } from 'vitest';
import { imageFallbackUrl, isProxyableMediaType } from './fallback';

describe('imageFallbackUrl', () => {
  it('builds the same key under the fallback origin', () => {
    expect(imageFallbackUrl('media/abc123.webp', 'https://images.example.com')).toBe(
      'https://images.example.com/media/abc123.webp',
    );
    expect(imageFallbackUrl('media/abc123.webp', 'https://images.example.com/')).toBe(
      'https://images.example.com/media/abc123.webp',
    );
    expect(imageFallbackUrl('media/a b.webp', 'https://images.example.com/assets')).toBe(
      'https://images.example.com/assets/media/a%20b.webp',
    );
  });

  it('is off when no fallback base is configured (production)', () => {
    expect(imageFallbackUrl('media/abc123.webp', '')).toBeNull();
  });

  it('rejects keys that could escape the fallback origin or prefix', () => {
    const base = 'https://images.example.com';
    expect(imageFallbackUrl('../secret', base)).toBeNull();
    expect(imageFallbackUrl('media/../../secret', base)).toBeNull();
    expect(imageFallbackUrl('/media/abc.webp', base)).toBeNull();
    expect(imageFallbackUrl('media//abc.webp', base)).toBeNull();
    expect(imageFallbackUrl('', base)).toBeNull();
    expect(imageFallbackUrl('media/abc.webp', 'not a url')).toBeNull();
    expect(imageFallbackUrl('media/abc.webp', 'ftp://images.example.com')).toBeNull();
  });
});

describe('isProxyableMediaType', () => {
  it('allows only media types the upload pipeline stores', () => {
    expect(isProxyableMediaType('image/webp')).toBe(true);
    expect(isProxyableMediaType('image/jpeg; charset=binary')).toBe(true);
    expect(isProxyableMediaType('video/mp4')).toBe(true);
    expect(isProxyableMediaType('text/html')).toBe(false);
    expect(isProxyableMediaType('image/svg+xml')).toBe(false);
    expect(isProxyableMediaType(null)).toBe(false);
  });
});
