import { describe, it, expect } from 'vitest';
import {
  effectiveImageDelivery,
  onDemandImageDeliveryAvailable,
  productEmailImageUrl,
  productImageSources,
  productImageUrl,
  validateImage,
} from './image';

describe('productImageUrl', () => {
  it('points at the R2-served object when there is a key', () => {
    expect(productImageUrl('media/abc.png')).toBe('/images/media/abc.png');
  });

  it('falls back to the placeholder when there is no image', () => {
    expect(productImageUrl(null)).toBe('/placeholder.png');
  });

  it('serves from an absolute base (R2 domain) when configured', () => {
    expect(productImageUrl('media/abc.png', 'https://images.example.com')).toBe(
      'https://images.example.com/media/abc.png',
    );
  });
});

describe('productImageSources', () => {
  it('keeps original delivery byte-for-byte compatible', () => {
    expect(
      productImageSources('media/abc.png', {
        baseUrl: 'https://images.example.com',
        delivery: 'original',
        usage: 'detail',
      }),
    ).toEqual({ src: 'https://images.example.com/media/abc.png' });
  });

  it('builds the bounded responsive ladder', () => {
    const sources = productImageSources('media/brass-pen.jpg', {
      baseUrl: 'https://images.example.com',
      delivery: 'cloudflare',
      usage: 'card',
    });

    expect(sources.src).toContain('/cdn-cgi/image/width=384,');
    expect(sources.src).toContain(
      'https://images.example.com/media/brass-pen.jpg',
    );
    expect(sources.src).toContain('fit=scale-down,format=auto,quality=82,onerror=redirect');
    expect(sources.srcset?.split(', /cdn-cgi/image/')).toHaveLength(4);
    for (const width of [128, 384, 768, 1024]) {
      expect(sources.srcset).toContain(`width=${width},`);
      expect(sources.srcset).toContain(`${width}w`);
    }
    expect(sources.sizes).toContain('384px');
  });

  // Every upload since the media library, and every object after the key rename,
  // lives under media/. Gating transforms on products/ alone silently served the
  // full-size original for all of them.
  // Keys are unique per upload, so a source URL can never serve different bytes.
  // A version parameter would only change every URL — re-transforming the whole
  // catalog, billed as new unique transformations for that month — for nothing.
  it('adds no cache-busting parameter to the transform source', () => {
    const sources = productImageSources('media/a9468bf665b439711b62.webp', {
      baseUrl: 'https://images.example.com',
      delivery: 'cloudflare',
    });
    expect(sources.src).not.toContain('?v=');
    expect(sources.srcset).not.toContain('?v=');
  });

  it('builds the same ladder for media/ keys', () => {
    const sources = productImageSources('media/a9468bf665b439711b62.webp', {
      baseUrl: 'https://images.example.com',
      delivery: 'cloudflare',
      usage: 'card',
    });

    expect(sources.srcset?.split(', /cdn-cgi/image/')).toHaveLength(4);
    expect(sources.src).toContain('/cdn-cgi/image/width=384,');
    expect(sources.src).toContain('https://images.example.com/media/a9468bf665b439711b62.webp');
  });

  it('still refuses keys outside the store\'s own prefixes', () => {
    for (const key of [
      'evil/abc.png',
      '/etc/passwd',
      'https://evil.example/a.jpg',
      'products/../private/a.jpg',
      'media/../../secret.png',
    ]) {
      const sources = productImageSources(key, {
        baseUrl: 'https://images.example.com',
        delivery: 'cloudflare',
      });
      expect(sources.srcset).toBeUndefined();
    }
  });

  it('uses detail and thumbnail fallbacks appropriate to their usage', () => {
    const detail = productImageSources('media/abc.png', {
      baseUrl: 'https://images.example.com',
      delivery: 'cloudflare',
      usage: 'detail',
    });
    const thumbnail = productImageSources('media/abc.png', {
      baseUrl: 'https://images.example.com',
      delivery: 'cloudflare',
      usage: 'thumbnail',
      sizes: '64px',
    });

    expect(detail.src).toContain('width=768');
    expect(thumbnail.src).toContain('width=128');
    expect(thumbnail.sizes).toBe('64px');
  });

  it('falls back instead of transforming untrusted or path-traversing keys', () => {
    for (const key of ['https://evil.example/a.jpg', 'products/../private/a.jpg']) {
      expect(
        productImageSources(key, {
          baseUrl: 'https://images.example.com',
          delivery: 'cloudflare',
        }),
      ).toEqual({ src: `https://images.example.com/${key}` });
    }
  });

  // The scoped mode is what dev/prod run to stay inside the free tier: it
  // covers the whole product page (the multi-MB-original LCP problem) and
  // catalog cards, which reuse the same width ladder and transform URLs
  // as detail/related-card, so they add no unique transformations.
  it('scoped delivery transforms product-page and catalog card usages', () => {
    const base = { baseUrl: 'https://images.example.com', delivery: 'cloudflare-home' as const };
    for (const usage of ['card', 'detail', 'thumbnail', 'related-card', 'home-hero', 'drops-large'] as const) {
      const sources = productImageSources('media/abc.png', { ...base, usage });
      // drops-large has no fallback width: src stays the original and the
      // browser picks from srcset. Every other usage's src is a transform.
      if (usage !== 'drops-large') {
        expect(sources.src, usage).toContain('/cdn-cgi/image/width=');
      }
      expect(sources.srcset, usage).toContain('/cdn-cgi/image/width=');
      expect(sources.sizes, usage).toBeDefined();
    }
    // Card fallback is the 384w rung of the shared ladder.
    expect(productImageSources('media/abc.png', { ...base, usage: 'card' }).src).toContain(
      'width=384',
    );
    // Detail fallback is the 768w rung, not the original.
    expect(productImageSources('media/abc.png', { ...base, usage: 'detail' }).src).toContain(
      'width=768',
    );
    expect(
      productImageSources('media/abc.png', { ...base, usage: 'thumbnail', sizes: '64px' }).src,
    ).toContain('width=128');
  });

  it('caps the zoom viewer at 1536w instead of the original', () => {
    const zoom = productImageSources('media/abc.png', {
      baseUrl: 'https://images.example.com',
      delivery: 'cloudflare-home',
      usage: 'zoom',
    });
    expect(zoom.src).toContain('width=1536');
    expect(zoom.srcset).toContain('1536w');
    expect(zoom.sizes).toBe('100vw');
    // Original delivery keeps the stored object byte-for-byte.
    expect(
      productImageSources('media/abc.png', {
        baseUrl: 'https://images.example.com',
        delivery: 'original',
        usage: 'zoom',
      }),
    ).toEqual({ src: 'https://images.example.com/media/abc.png' });
  });

  // The banner/carousel hero is truly full-bleed, so sizes stays 100vw; the
  // ladder's intermediate rungs (640/896/1280) are what stop a 1280px
  // desktop or 390px DPR-2 phone from overshooting to 1536w/1024w.
  it('home-hero keeps 100vw sizes with intermediate ladder rungs', () => {
    const hero = productImageSources('media/abc.png', {
      baseUrl: 'https://images.example.com',
      delivery: 'cloudflare-home',
      usage: 'home-hero',
    });
    expect(hero.sizes).toBe('100vw');
    expect(hero.src).toContain('width=768');
    for (const width of [384, 512, 640, 768, 896, 1024, 1280, 1536]) {
      expect(hero.srcset).toContain(`${width}w`);
    }
    // Split-hero callers override sizes with their capped slot; the ladder
    // (and its retina headroom) is unchanged.
    const split = productImageSources('media/abc.png', {
      baseUrl: 'https://images.example.com',
      delivery: 'cloudflare-home',
      usage: 'home-hero',
      sizes: '(min-width: 72rem) 466px, calc(100vw - 50px)',
    });
    expect(split.sizes).toBe('(min-width: 72rem) 466px, calc(100vw - 50px)');
    expect(split.srcset).toContain('1536w');
  });

  it('scoped delivery serves AVIF originals directly (free tier cannot decode them)', () => {
    for (const usage of ['card', 'detail', 'related-card', 'zoom'] as const) {
      expect(
        productImageSources('media/cover.avif', {
          baseUrl: 'https://images.example.com',
          delivery: 'cloudflare-home',
          usage,
        }),
        usage,
      ).toEqual({ src: 'https://images.example.com/media/cover.avif' });
    }
  });

  it('requires an HTTPS image base before the dashboard can offer on-demand delivery', () => {
    expect(onDemandImageDeliveryAvailable('https://images.example.com')).toBe(true);
    expect(onDemandImageDeliveryAvailable('http://images.example.com')).toBe(false);
    expect(onDemandImageDeliveryAvailable('not a url')).toBe(false);
  });

  it('builds an absolute square JPEG thumbnail for email', () => {
    const url = productEmailImageUrl(
      'media/abc.png',
      'https://shop.example.com',
      'https://images.example.com',
      'cloudflare',
    );
    expect(url).toContain('https://shop.example.com/cdn-cgi/image/');
    expect(url).toContain('width=96,height=96,fit=cover,format=jpeg,quality=80');
    expect(url).toContain('https://images.example.com/media/abc.png');
  });
});

function file(type: string, bytes: number): File {
  return new File([new Uint8Array(bytes)], 'x', { type });
}

describe('validateImage', () => {
  const MAGIC: Record<string, number[]> = {
    'image/jpeg': [0xff, 0xd8, 0xff, 0xe0],
    'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    'image/gif': [...'GIF89a'].map((c) => c.charCodeAt(0)),
    'image/webp': [...'RIFF', 0, 0, 0, 0, ...'WEBP'].map((c) =>
      typeof c === 'string' ? c.charCodeAt(0) : c,
    ),
  };
  const image = (type: string, size = 1024) => {
    const bytes = new Uint8Array(size);
    bytes.set(MAGIC[type] ?? [], 0);
    return new File([bytes], 'x', { type });
  };

  it('accepts the supported image types under the size limit', async () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/gif']) {
      expect(await validateImage(image(type))).toBeNull();
    }
  });

  it('rejects a non-image type', async () => {
    expect(await validateImage(file('application/pdf', 1024))).toMatch(/JPEG|PNG|WebP|GIF/);
  });

  it('rejects content mismatched with the declared type', async () => {
    expect(await validateImage(file('image/png', 1024))).toMatch(/not a valid image/);
  });

  it('rejects files larger than 5 MB', async () => {
    expect(await validateImage(image('image/png', 5 * 1024 * 1024 + 1))).toMatch(/5 MB/);
  });
});

describe('effectiveImageDelivery', () => {
  it('forces originals when transforms are disabled (dev)', () => {
    expect(effectiveImageDelivery('cloudflare-home', false)).toBe('original');
    expect(effectiveImageDelivery('cloudflare', false)).toBe('original');
    expect(effectiveImageDelivery('original', false)).toBe('original');
  });

  it('keeps the stored mode when transforms are enabled (production)', () => {
    expect(effectiveImageDelivery('cloudflare-home', true)).toBe('cloudflare-home');
    expect(effectiveImageDelivery('cloudflare', true)).toBe('cloudflare');
  });

  it('disabled delivery emits a direct original URL with no srcset', () => {
    const sources = productImageSources('media/abc.webp', {
      baseUrl: 'https://dev.kailashorigin.com/images',
      delivery: effectiveImageDelivery('cloudflare-home', false),
      usage: 'home-hero',
    });
    expect(sources.src).toBe('https://dev.kailashorigin.com/images/media/abc.webp');
    expect(sources.srcset).toBeUndefined();
  });
});
