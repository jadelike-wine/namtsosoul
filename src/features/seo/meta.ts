import { currencyDecimals, toMajorUnits } from '../../money';

/**
 * Pure SEO metadata builders — no bindings, no request context, so every
 * shape the routes emit is unit-testable without standing up a Worker.
 * Routes/Layout resolve the values (origin, store name, price) and pass
 * them in; nothing here invents store facts.
 */

/**
 * Serialize a JSON-LD object for embedding in a <script> tag. Escaping
 * `<`/`>`/`&` as unicode escapes keeps a name like `</script><script>…`
 * from breaking out of the tag while staying valid JSON that parsers
 * decode back to the original text.
 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Organization structured data from confirmed fields only: the store
 * name, the site URL, and the logo when the merchant has set one.
 * No address/telephone/social profiles — the store has not published
 * those anywhere this code can read.
 */
export function organizationJsonLd(input: {
  name: string;
  url: string;
  logoUrl?: string | null;
}): string {
  return serializeJsonLd({
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: input.name,
    url: input.url,
    ...(input.logoUrl ? { logo: input.logoUrl } : {}),
  });
}

export interface BreadcrumbItem {
  name: string;
  /** Absolute URL of this level. */
  url: string;
}

/** BreadcrumbList mirroring the page's real hierarchy, root first. */
export function breadcrumbJsonLd(items: BreadcrumbItem[]): string {
  return serializeJsonLd({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  });
}

/**
 * og:price:amount / og:price:currency for a product page. The amount is
 * the major-unit value at the currency's own precision (the same
 * conversion the Product JSON-LD offer uses), never a hardcoded /100.
 */
export function productOgPrice(
  priceCents: number,
  currency: string,
): { amount: string; currency: string } {
  return {
    amount: toMajorUnits(priceCents, currency).toFixed(currencyDecimals(currency)),
    currency: currency.toUpperCase(),
  };
}

/**
 * Homepage meta/og description. Copy is the store's existing brand
 * wording — the hero lede and the "Our approach" note in
 * src/design/Home.astro — not new claims written for search engines.
 */
export function homeMetaDescription(locale: 'en' | 'zh-CN'): string {
  return locale === 'zh-CN'
    ? '安静的设计，诚实的材料，值得长久陪伴的物件——让日常的每个瞬间都多一分从容与用心。'
    : 'Quiet design, honest materials, and pieces that stay with you — objects that bring ease and intention to everyday moments.';
}

/**
 * Category meta/og description fallback for categories with no description
 * of their own. Reuses the catalog page's existing brand wording with the
 * category name slotted in — no new claims about the category itself.
 */
export function categoryMetaDescription(name: string, locale: 'en' | 'zh-CN'): string {
  return locale === 'zh-CN'
    ? `浏览${name}——安静的设计，诚实的材料，值得长久陪伴的物件。`
    : `Shop ${name} — quiet design, honest materials, and pieces that stay with you.`;
}

/**
 * Meta/og description truncation on a word boundary. Layout previously
 * hard-sliced at 160, ending English mid-word and Chinese mid-sentence.
 * CJK text has no spaces, so fall back to the last sentence punctuation
 * in the back half; only a run with neither gets the hard cut.
 */
export function truncateMetaDescription(text: string, maxLength = 160): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) return clean;
  const cut = clean.slice(0, maxLength - 1);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace > maxLength / 2) return `${cut.slice(0, lastSpace).trimEnd()}…`;
  const punct = Math.max(
    cut.lastIndexOf('。'), cut.lastIndexOf('，'), cut.lastIndexOf('、'),
    cut.lastIndexOf('；'), cut.lastIndexOf('：'),
  );
  if (punct > maxLength / 2) return `${cut.slice(0, punct + 1)}…`;
  return `${cut.trimEnd()}…`;
}

/**
 * URL handed to the share sheet / clipboard. The sharer's utm_* (and
 * click ids) must not leak into the recipient's attribution, so they are
 * stripped and replaced with our own share marker; functional params
 * (style/size deep links) survive. The inline share scripts mirror this
 * logic — keep the two in step.
 */
export function shareUrl(href: string): string {
  const url = new URL(href);
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('utm_') || key === 'gclid' || key === 'fbclid') {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.set('utm_source', 'share');
  url.searchParams.set('utm_medium', 'social');
  return url.href;
}
