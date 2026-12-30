import { parseCartKey } from '../cart/key';

/**
 * The blessing services offered in the product page's add-on bar, in display
 * order. Identified by slug because that is the stable merchant-facing handle;
 * price and image come from the product row at render time, so editing the
 * service in the admin updates the bar with no deploy. The bar's short
 * display copy is captain-approved per slug (ADDON_BAR_COPY below) — the
 * long DB product names stay untouched for the service's own page, cart and
 * orders. Renaming a slug in the admin removes it from the bar rather than
 * breaking the page.
 */
export const ADDON_SERVICE_SLUGS = [
  'himalayan-dedication-ritual-for-your-jewelry',
  'butter-lamps-offered-at-jokhang-temple',
  'sacred-winds-of-tibet-prayer-flag-offering',
] as const;

/**
 * Short card copy for the add-on bar, per slug and locale. Display only:
 * DB product name/price are never changed by this table, and a slug missing
 * here falls back to the row's own name/subtitle.
 */
export const ADDON_BAR_COPY: Readonly<
  Record<string, { name: { en: string; zh: string }; subtitle: { en: string; zh: string } }>
> = {
  'himalayan-dedication-ritual-for-your-jewelry': {
    name: { en: 'Jewelry Blessing Ritual', zh: '饰品祝福仪式' },
    subtitle: { en: 'For your jewelry', zh: '为你的饰品祈福' },
  },
  'butter-lamps-offered-at-jokhang-temple': {
    name: { en: 'Butter Lamp Offering', zh: '酥油灯供奉' },
    subtitle: { en: 'Ritual in Tibet', zh: '在西藏举行的仪式' },
  },
  'sacred-winds-of-tibet-prayer-flag-offering': {
    name: { en: 'Prayer Flag Offering', zh: '经幡供奉' },
    subtitle: { en: 'Ritual in Tibet', zh: '在西藏举行的仪式' },
  },
};

/** Short bar copy for a slug in the shopper's locale, if one is approved. */
export function addonBarCopy(
  slug: string,
  locale: string | undefined,
): { name: string; subtitle: string } | undefined {
  const copy = ADDON_BAR_COPY[slug];
  if (!copy) return undefined;
  const zh = locale === 'zh-CN';
  return {
    name: zh ? copy.name.zh : copy.name.en,
    subtitle: zh ? copy.subtitle.zh : copy.subtitle.en,
  };
}

/**
 * Bar subtitle used only when the service row carries no authored short
 * description or description yet (e.g. a service still being listed in the
 * admin). Authored copy always wins, so editing the product updates the bar.
 */
const ADDON_SUBTITLE_FALLBACKS: Readonly<Record<string, string>> = {
  'sacred-winds-of-tibet-prayer-flag-offering':
    'Leave your name and blessing message, and traditional prayer flags will be hung for you at a sacred site in Tibet.',
};

export function isAddonServiceSlug(slug: string): boolean {
  return (ADDON_SERVICE_SLUGS as readonly string[]).includes(slug);
}

/**
 * Service/digital rule shared by the home selector sections and the product
 * page's information tabs (captain's call, 2026-12-30: distinguish by product
 * type/tag like Shopify, not by shipping flag). A product is a service when
 * its tags carry `service` (or `digital` for downloads), or it is one of the
 * known blessing-service slugs (kept so existing services classify before
 * their tags are backfilled in the admin). `requires_shipping` only says
 * whether a parcel ships — a physical product with shipping switched off is
 * no longer misclassified as a service.
 */
export const SERVICE_TAGS = ['service', 'digital'] as const;

export function hasServiceTag(tags: string | null | undefined): boolean {
  if (!tags) return false;
  const set = new Set(tags.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean));
  return SERVICE_TAGS.some((t) => set.has(t));
}

export function isServiceProduct(product: {
  slug: string;
  requires_shipping?: number;
  tags?: string | null;
}): boolean {
  return isAddonServiceSlug(product.slug) || hasServiceTag(product.tags);
}

/** The slice of a product row the add-on bar selection needs. */
export interface AddonServiceRow {
  slug: string;
  name: string;
  name_zh?: string | null;
  short_description: string | null;
  description: string | null;
  price_cents: number;
  compare_at_cents?: number | null;
  image_key: string | null;
  stock: number;
  public_id: string | null;
}

/**
 * Order service rows for the bar and drop the one whose page is being viewed:
 * a service's own detail page never offers itself (the other services still
 * show, so the bar is not empty there). Rows for services not yet listed
 * (missing or inactive in the DB) never reach here or are dropped, so the
 * bar renders no broken entry while a service is still being set up.
 * Out-of-stock rows are dropped too —
 * the bar's one-tap add has no variant picker to fall back on.
 */
export function selectAddonServices<T extends AddonServiceRow>(
  rows: readonly T[],
  currentSlug: string,
): T[] {
  const bySlug = new Map(rows.map((row) => [row.slug, row]));
  return ADDON_SERVICE_SLUGS.filter((slug) => slug !== currentSlug)
    .map((slug) => bySlug.get(slug))
    .filter((row): row is T => row !== undefined && row.stock > 0 && !!row.public_id);
}

/**
 * One subtitle sentence for the bar: the first sentence of the authored short
 * description, else of the description. Plain text only — the bar never renders
 * Markdown, so authored markup is stripped rather than interpreted.
 */
export function addonSubtitle(row: AddonServiceRow): string {
  const source = (row.short_description?.trim() || row.description?.trim() || '')
    .replace(/\s+/g, ' ')
    .replace(/[*_`#>]/g, '');
  const firstSentence = source.match(/^.*?[.!?。！？](?=\s|$)/)?.[0] ?? source;
  return firstSentence.trim() || ADDON_SUBTITLE_FALLBACKS[row.slug] || '';
}

/**
 * True when any cart line already holds this product (any variant/note).
 * A blessing service is bought once per order — one dedication covers every
 * item in the order — so the bar shows it as added instead of stacking a
 * second copy, and the cart route refuses a duplicate add the same way.
 */
export function cartHasProduct(
  items: Readonly<Record<string, number>>,
  productPublicId: string,
): boolean {
  return Object.keys(items).some(
    (key) => parseCartKey(key)?.productPublicId === productPublicId,
  );
}

/**
 * Drop every cart line holding this product (any variant/note), with the
 * lines' notes. The add-on bar toggles a service off without knowing the
 * exact line key — a service added from its own page may carry a note, so
 * the key is not just the product id. Returns fresh records; the caller's
 * cart is untouched.
 */
export function withoutProductLines(
  items: Readonly<Record<string, number>>,
  notes: Readonly<Record<string, string>>,
  productPublicId: string,
): { items: Record<string, number>; notes: Record<string, string> } {
  const nextItems: Record<string, number> = {};
  const nextNotes: Record<string, string> = {};
  for (const [key, qty] of Object.entries(items)) {
    if (parseCartKey(key)?.productPublicId === productPublicId) continue;
    nextItems[key] = qty;
    if (notes[key] !== undefined) nextNotes[key] = notes[key];
  }
  return { items: nextItems, notes: nextNotes };
}
