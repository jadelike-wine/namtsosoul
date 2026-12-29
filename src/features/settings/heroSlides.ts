/**
 * Homepage hero carousel slides. One bounded JSON document in settings,
 * edited atomically in the admin (see /admin/hero-carousel) and read on
 * every homepage render through parseStoreSettings.
 *
 * Absent (never configured) is distinct from configured-but-empty: absent
 * lets the homepage show the built-in captain-provided banner slides
 * (HERO_DEFAULT_SLIDES, copy baked into the artwork), while an explicitly
 * saved empty/disabled document falls back to the classic hero. Saving a
 * configured document replaces the built-in slides entirely.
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

/**
 * Built-in homepage slides shown until the merchant saves a hero document
 * in the admin. Captain-provided artwork (public/hero/, 2.4:1) with the
 * headline and call-to-action baked into the left of each image, so the
 * template renders the whole banner as one link with no HTML overlay copy.
 * Order and links follow the baked calls to action. Responsive 768/1280
 * variants sit beside each original for srcset.
 */
export interface HeroDefaultSlide {
  src: string;
  srcset: string;
  /** Baked headline; doubles as the slide title and image alt text. */
  title: string;
  href: string;
}

const heroDefaultSlide = (file: string, title: string, href: string, width = 1942): HeroDefaultSlide => ({
  src: `/hero/${file}.webp`,
  srcset: `/hero/${file}-768.webp 768w, /hero/${file}-1280.webp 1280w, /hero/${file}.webp ${width}w`,
  title,
  href,
});

export const HERO_DEFAULT_SLIDES: HeroDefaultSlide[] = [
  heroDefaultSlide(
    '01-butter-lamps',
    'Light a Flame, Receive a Blessing',
    '/products/butter-lamps-offered-at-jokhang-temple',
  ),
  heroDefaultSlide('02-weaving', 'Threads of Heritage, Woven with Heart', '/products'),
  heroDefaultSlide('03-sacred-treasures', 'Sacred Treasures, Close to Your Heart', '/products'),
  heroDefaultSlide('04-bound-by-tradition', 'Bound by Tradition, Guided by Hope', '/products'),
  heroDefaultSlide('05-carry-a-blessing', 'Carry a Blessing, Keep It Close', '/products'),
  heroDefaultSlide('06-rooted-in-reverence', 'Rooted in Reverence, Made for Your Journey', '/pages/about'),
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

/**
 * Indexes of slides whose visible copy still contains placeholder wording
 * (e.g. the prefilled "Placeholder — replace in admin" draft). Saving is
 * not blocked — the admin page warns instead, because placeholder copy on
 * a slide with an image goes live on the homepage verbatim. Only slides
 * with an image render, so imageless drafts are not flagged.
 */
export function heroSlidesWithPlaceholderCopy(slides: readonly HeroSlide[]): number[] {
  const indexes: number[] = [];
  slides.forEach((slide, index) => {
    if (!slide.imageKey) return;
    const copy = `${slide.title} ${slide.subtitle} ${slide.ctaLabel}`.toLowerCase();
    if (copy.includes('placeholder') || copy.includes('lorem ipsum')) indexes.push(index);
  });
  return indexes;
}

/**
 * Indexes of imaged slides with no working CTA (label or href missing):
 * the homepage renders the button only when both are set, so such a slide
 * is a full-screen banner with no exit. Saving is not blocked — the admin
 * page warns instead (same pattern as placeholder copy). Imageless drafts
 * never render and are not flagged.
 */
export function heroSlidesWithoutCta(slides: readonly HeroSlide[]): number[] {
  const indexes: number[] = [];
  slides.forEach((slide, index) => {
    if (!slide.imageKey) return;
    if (!slide.ctaLabel.trim() || !slide.ctaHref.trim()) indexes.push(index);
  });
  return indexes;
}
