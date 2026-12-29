import { describe, expect, it } from 'vitest';
import { imageFallbackUrl, isProxyableMediaType, isPublicImageKey } from './fallback';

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

describe('isPublicImageKey', () => {
  it('allows only the public catalog image namespaces', () => {
    expect(isPublicImageKey('media/abc123.webp')).toBe(true);
    expect(isPublicImageKey('media/clip.mp4')).toBe(true);
    // Seeded style/gallery images live nested under products/<slug>/.
    expect(isPublicImageKey('products/fortune-harmony/ink-scroll-01-hero.avif')).toBe(true);
    expect(isPublicImageKey('products/fortune-harmony/notes.txt')).toBe(false);
    expect(isPublicImageKey('products/../shopify-exports/exp_abc.zip')).toBe(false);
    expect(isPublicImageKey('shopify-exports/exp_abc.zip')).toBe(false);
    expect(isPublicImageKey('deliverables/file.pdf')).toBe(false);
    expect(isPublicImageKey('abc123.webp')).toBe(false);
    expect(isPublicImageKey('media')).toBe(false);
    expect(isPublicImageKey('')).toBe(false);
  });

  it('rejects traversal and empty segments', () => {
    expect(isPublicImageKey('media/../shopify-exports/exp_abc.zip')).toBe(false);
    expect(isPublicImageKey('media//abc.webp')).toBe(false);
    expect(isPublicImageKey('media/./abc.webp')).toBe(false);
    expect(isPublicImageKey('media\\..\\secret')).toBe(false);
  });
});
