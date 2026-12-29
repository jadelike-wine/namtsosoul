import { describe, expect, it } from 'vitest';
import {
  activeHeroSlides,
  heroSlideImageKeys,
  heroSlidesWithPlaceholderCopy,
  heroSlidesWithoutCta,
  HERO_DEFAULT_SLIDES,
  parseHeroSlides,
  readHeroSlidesForm,
  serializeHeroSlides,
  type HeroSlidesDocument,
} from './heroSlides';

const doc: HeroSlidesDocument = {
  schema: 1,
  enabled: true,
  slides: [
    { imageKey: 'hero/a.jpg', title: 'One', subtitle: 'First', ctaLabel: 'Shop', ctaHref: '/products' },
    { imageKey: '', title: 'No image yet', subtitle: '', ctaLabel: '', ctaHref: '' },
  ],
};

describe('parseHeroSlides', () => {
  it('distinguishes absent from configured-empty', () => {
    expect(parseHeroSlides(null).status).toBe('absent');
    expect(parseHeroSlides('').status).toBe('absent');
    const empty = parseHeroSlides(serializeHeroSlides({ schema: 1, enabled: true, slides: [] }));
    expect(empty.status).toBe('valid');
  });

  it('round-trips a saved document', () => {
    const parsed = parseHeroSlides(serializeHeroSlides(doc));
    expect(parsed).toEqual({ status: 'valid', config: doc });
  });

  it('rejects malformed and unsafe documents', () => {
    expect(parseHeroSlides('{nope').status).toBe('invalid');
    expect(parseHeroSlides(JSON.stringify({ schema: 99, enabled: true, slides: [] })).status).toBe('invalid');
    const unsafe = serializeHeroSlides({
      schema: 1,
      enabled: true,
      slides: [{ imageKey: 'a.jpg', title: 'x', subtitle: '', ctaLabel: 'go', ctaHref: 'javascript:alert(1)' }],
    });
    expect(parseHeroSlides(unsafe).status).toBe('invalid');
  });
});

describe('activeHeroSlides', () => {
  it('keeps only enabled slides with an image', () => {
    expect(activeHeroSlides(parseHeroSlides(serializeHeroSlides(doc)))).toHaveLength(1);
    const disabled = { ...doc, enabled: false };
    expect(activeHeroSlides(parseHeroSlides(serializeHeroSlides(disabled)))).toEqual([]);
    expect(activeHeroSlides({ status: 'absent' })).toEqual([]);
  });
});

describe('heroSlideImageKeys', () => {
  it('lists referenced keys once', () => {
    expect(heroSlideImageKeys(serializeHeroSlides(doc))).toEqual(['hero/a.jpg']);
    expect(heroSlideImageKeys(null)).toEqual([]);
  });
});

describe('readHeroSlidesForm', () => {
  it('reads parallel field lists in order and drops blank rows', () => {
    const fields: Record<string, string[]> = {
      slide_image_key: ['hero/a.jpg', ''],
      slide_title: [' One ', ''],
      slide_subtitle: ['First', ''],
      slide_cta_label: ['Shop', ''],
      slide_cta_href: ['/products', ''],
    };
    const { document, errors } = readHeroSlidesForm((name) => fields[name] ?? [], true);
    expect(errors).toEqual([]);
    expect(document.slides).toEqual([
      { imageKey: 'hero/a.jpg', title: 'One', subtitle: 'First', ctaLabel: 'Shop', ctaHref: '/products' },
    ]);
  });

  it('flags a button label without a link', () => {
    const fields: Record<string, string[]> = {
      slide_image_key: ['hero/a.jpg'],
      slide_title: ['One'],
      slide_cta_label: ['Shop'],
      slide_cta_href: [''],
    };
    const { errors } = readHeroSlidesForm((name) => fields[name] ?? [], true);
    expect(errors.map((e) => e.field)).toContain('ctaHref');
  });
});

describe('HERO_DEFAULT_SLIDES', () => {
  it('ships six baked banners in captain order with safe links', () => {
    expect(HERO_DEFAULT_SLIDES).toHaveLength(6);
    expect(HERO_DEFAULT_SLIDES.map((slide) => slide.src)).toEqual([
      '/hero/01-butter-lamps.webp',
      '/hero/02-weaving.webp',
      '/hero/03-sacred-treasures.webp',
      '/hero/04-bound-by-tradition.webp',
      '/hero/05-carry-a-blessing.webp',
      '/hero/06-rooted-in-reverence.webp',
    ]);
    for (const slide of HERO_DEFAULT_SLIDES) {
      expect(slide.title.length).toBeGreaterThan(0);
      expect(slide.href.startsWith('/')).toBe(true);
      expect(slide.srcset).toContain('768w');
      expect(slide.srcset).toContain('1280w');
    }
  });
});

describe('heroSlidesWithPlaceholderCopy', () => {
  const slide = (imageKey: string, title: string, subtitle = '', ctaLabel = '') => ({
    imageKey, title, subtitle, ctaLabel, ctaHref: '',
  });
  it('flags imaged slides with placeholder wording in any copy field', () => {
    expect(heroSlidesWithPlaceholderCopy([
      slide('a.jpg', 'Placeholder — replace in admin'),
      slide('b.jpg', 'Real title', 'Lorem ipsum dolor'),
      slide('c.jpg', 'Real title', '', 'PLACEHOLDER'),
      slide('d.jpg', 'Light a Flame, Receive a Blessing'),
    ])).toEqual([0, 1, 2]);
  });
  it('ignores imageless drafts (they never render)', () => {
    expect(heroSlidesWithPlaceholderCopy([slide('', 'Placeholder')])).toEqual([]);
    expect(heroSlidesWithPlaceholderCopy([])).toEqual([]);
  });
});

describe('heroSlidesWithoutCta', () => {
  const slide = (imageKey: string, ctaLabel: string, ctaHref: string) => ({
    imageKey, title: 'T', subtitle: '', ctaLabel, ctaHref,
  });
  it('flags imaged slides missing a CTA label or link', () => {
    expect(heroSlidesWithoutCta([
      slide('a.jpg', '', '/products'),
      slide('b.jpg', 'Shop', ''),
      slide('c.jpg', '  ', '  '),
      slide('d.jpg', 'Shop', '/products'),
    ])).toEqual([0, 1, 2]);
  });
  it('ignores imageless drafts (they never render)', () => {
    expect(heroSlidesWithoutCta([slide('', '', '')])).toEqual([]);
    expect(heroSlidesWithoutCta([])).toEqual([]);
  });
});
