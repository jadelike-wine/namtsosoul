/**
 * Homepage hero carousel slides. One bounded JSON document in settings,
 * edited atomically in the admin (see /admin/hero-carousel) and read on
 * every homepage render through parseStoreSettings.
 *
 * Absent (never configured) is distinct from configured-but-empty: absent
 * lets the homepage show placeholder slides built from product photos so
 * the carousel is visible before the merchant uploads banner art, while an
 * explicitly saved empty/disabled document falls back to the classic hero.
 */
export const HERO_SLIDES_KEY = 'home_hero_slides';
export const HERO_SLIDES_SCHEMA_VERSION = 1;
export const HERO_SLIDES_MAX = 8;

export const HERO_SLIDES_LIMITS = {
  title: 120,
  subtitle: 240,
  ctaLabel: 60,
  ctaHref: 500,
  imageKey: 500,
  json: 16 * 1024,
} as const;

export interface HeroSlide {
  /** Media image_key for the slide background; empty = slide is skipped. */
  imageKey: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  /** Site-relative path or absolute http(s) URL; empty = no button. */
  ctaHref: string;
}

export interface HeroSlidesDocument {
  schema: number;
  enabled: boolean;
  slides: HeroSlide[];
}

export type ParsedHeroSlides =
  | { status: 'absent' }
  | { status: 'valid'; config: HeroSlidesDocument }
  | { status: 'invalid'; error: string };

export interface HeroSlidesValidationError {
  index?: number;
  field?: 'title' | 'subtitle' | 'ctaLabel' | 'ctaHref' | 'imageKey';
  message: string;
}

/** Example copy for the placeholder slides shown before any configuration. */
export const HERO_PLACEHOLDER_COPY: Array<Pick<HeroSlide, 'title' | 'subtitle' | 'ctaLabel' | 'ctaHref'>> = [
  {
    title: 'Placeholder — replace in admin',
    subtitle: 'Example slide one. Upload banner art and edit this copy under Admin → Hero Carousel.',
    ctaLabel: 'Shop the collection',
    ctaHref: '/products',
  },
  {
    title: 'Placeholder — second slide',
    subtitle: 'Example slide two. Each slide carries its own image, title, subtitle and button.',
    ctaLabel: 'Explore',
    ctaHref: '/products',
  },
  {
    title: 'Placeholder — third slide',
    subtitle: 'Example slide three. Delete every slide in the admin to return to the classic hero.',
    ctaLabel: 'Our story',
    ctaHref: '/pages/about',
  },
];

function isSafeHref(href: string): boolean {
  if (!href) return true;
  if (href.startsWith('/') && !href.startsWith('//')) return true;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function validateHeroSlides(doc: HeroSlidesDocument): HeroSlidesValidationError[] {
  const errors: HeroSlidesValidationError[] = [];
  if (!Array.isArray(doc.slides) || doc.slides.length > HERO_SLIDES_MAX) {
    errors.push({ message: `At most ${HERO_SLIDES_MAX} hero slides are allowed.` });
    return errors;
  }
  doc.slides.forEach((slide, index) => {
    const label = `Slide ${index + 1}`;
    if (slide.imageKey.length > HERO_SLIDES_LIMITS.imageKey) {
      errors.push({ index, field: 'imageKey', message: `${label} image key is too long.` });
    }
    if (slide.title.length > HERO_SLIDES_LIMITS.title) {
      errors.push({ index, field: 'title', message: `${label} title must be ${HERO_SLIDES_LIMITS.title} characters or fewer.` });
    }
    if (slide.subtitle.length > HERO_SLIDES_LIMITS.subtitle) {
      errors.push({ index, field: 'subtitle', message: `${label} subtitle must be ${HERO_SLIDES_LIMITS.subtitle} characters or fewer.` });
    }
    if (slide.ctaLabel.length > HERO_SLIDES_LIMITS.ctaLabel) {
      errors.push({ index, field: 'ctaLabel', message: `${label} button label must be ${HERO_SLIDES_LIMITS.ctaLabel} characters or fewer.` });
    }
    if (slide.ctaHref.length > HERO_SLIDES_LIMITS.ctaHref || !isSafeHref(slide.ctaHref)) {
      errors.push({ index, field: 'ctaHref', message: `${label} button link must be a site path (starting with /) or an http(s) URL.` });
    }
    if (slide.ctaLabel && !slide.ctaHref) {
      errors.push({ index, field: 'ctaHref', message: `${label} has a button label but no button link.` });
    }
  });
  return errors;
}

function coerceSlide(value: unknown): HeroSlide {
  const input = (value && typeof value === 'object' ? value : {}) as Partial<HeroSlide>;
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return {
    imageKey: text(input.imageKey),
    title: text(input.title),
    subtitle: text(input.subtitle),
    ctaLabel: text(input.ctaLabel),
    ctaHref: text(input.ctaHref),
  };
}

export function parseHeroSlides(raw: string | null | undefined): ParsedHeroSlides {
  if (raw == null || raw === '') return { status: 'absent' };
  if (new TextEncoder().encode(raw).length > HERO_SLIDES_LIMITS.json) {
    return { status: 'invalid', error: 'The stored hero carousel configuration is too large.' };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { status: 'invalid', error: 'The stored hero carousel configuration is not valid JSON.' };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { status: 'invalid', error: 'The stored hero carousel configuration is malformed.' };
  }
  const input = value as Partial<HeroSlidesDocument>;
  if (input.schema !== HERO_SLIDES_SCHEMA_VERSION) {
    return { status: 'invalid', error: `Unsupported hero carousel schema version ${String(input.schema)}.` };
  }
  const config: HeroSlidesDocument = {
    schema: HERO_SLIDES_SCHEMA_VERSION,
    enabled: input.enabled === true,
    slides: Array.isArray(input.slides) ? input.slides.map(coerceSlide) : [],
  };
  const errors = validateHeroSlides(config);
  return errors.length
    ? { status: 'invalid', error: errors[0]!.message }
    : { status: 'valid', config };
}

export function serializeHeroSlides(doc: HeroSlidesDocument): string {
  return JSON.stringify({ ...doc, schema: HERO_SLIDES_SCHEMA_VERSION });
}

/** Slides that can actually render: configured, enabled, with an image. */
export function activeHeroSlides(parsed: ParsedHeroSlides): HeroSlide[] {
  if (parsed.status !== 'valid' || !parsed.config.enabled) return [];
  return parsed.config.slides.filter((slide) => slide.imageKey);
}

/** Image keys referenced by the stored document, for media usage checks. */
export function heroSlideImageKeys(raw: string | null | undefined): string[] {
  const parsed = parseHeroSlides(raw);
  if (parsed.status !== 'valid') return [];
  return [...new Set(parsed.config.slides.map((slide) => slide.imageKey).filter(Boolean))];
}

/**
 * Read the admin form. Slides arrive as parallel `slide_*` field lists in
 * DOM order, so add/remove/reorder in the browser needs no index bookkeeping.
 * A completely blank row (no image, no copy) is dropped rather than saved.
 */
export function readHeroSlidesForm(getAll: (name: string) => string[], enabled: boolean) {
  const imageKeys = getAll('slide_image_key');
  const titles = getAll('slide_title');
  const subtitles = getAll('slide_subtitle');
  const ctaLabels = getAll('slide_cta_label');
  const ctaHrefs = getAll('slide_cta_href');
  const count = Math.max(imageKeys.length, titles.length, subtitles.length, ctaLabels.length, ctaHrefs.length);
  const slides: HeroSlide[] = [];
  for (let i = 0; i < count; i += 1) {
    const slide = coerceSlide({
      imageKey: imageKeys[i] ?? '',
      title: titles[i] ?? '',
      subtitle: subtitles[i] ?? '',
      ctaLabel: ctaLabels[i] ?? '',
      ctaHref: ctaHrefs[i] ?? '',
    });
    if (slide.imageKey || slide.title || slide.subtitle || slide.ctaLabel || slide.ctaHref) {
      slides.push(slide);
    }
  }
  const document: HeroSlidesDocument = {
    schema: HERO_SLIDES_SCHEMA_VERSION,
    enabled,
    slides,
  };
  return { document, errors: validateHeroSlides(document) };
}
