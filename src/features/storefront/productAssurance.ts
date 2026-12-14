import { renderMarkdown } from '../pages/markdown';
import type { ParsedProductAssurance } from '../settings/productAssurance';
import {
  faqItemRenders,
  isTrustIcon,
  trustItemRenders,
} from '../settings/productAssurance';
import type {
  ProductAssuranceModel,
  ProductFaqItemModel,
  ProductTrustItemModel,
} from './models';

export interface BuildProductAssuranceOptions {
  /** config.images.baseUrl — lets an answer's /images/ media resolve. */
  imageBaseUrl: string;
}

/**
 * Turn the stored document into what the default theme renders.
 *
 * Fails closed: absent, disabled, or invalid all produce `null`, so a corrupt
 * row can never leave an empty heading, an empty card, or a half-rendered
 * section on every product page. Each section is decided independently — the
 * trust cards can show while the FAQ is switched off, and vice versa.
 *
 * This is store-wide content: every product page shares it. Per-product facts
 * stay in the product's own specs/description/design story.
 */
export function buildProductAssurance(
  parsed: ParsedProductAssurance | null | undefined,
  options: BuildProductAssuranceOptions,
): ProductAssuranceModel | null {
  if (!parsed || parsed.status !== 'valid') return null;
  const config = parsed.config;

  let trust: ProductAssuranceModel['trust'] = null;
  if (config.trustEnabled) {
    const items: ProductTrustItemModel[] = config.trustItems
      .filter(trustItemRenders)
      .map((item) => ({
        // trustItemRenders() has already established the icon is a known key.
        icon: isTrustIcon(item.icon) ? item.icon : 'general',
        title: item.title.trim(),
        body: item.body.trim() || null,
      }));
    if (items.length > 0) {
      trust = { title: config.trustTitle.trim() || null, items };
    }
  }

  let faq: ProductAssuranceModel['faq'] = null;
  if (config.faqEnabled) {
    const items: ProductFaqItemModel[] = config.faqItems
      .filter(faqItemRenders)
      .map((item) => ({
        question: item.question.trim(),
        // Same renderMarkdown trust boundary as pages and product descriptions:
        // raw HTML is escaped, and dangerous link schemes never reach the page.
        answerHtml: renderMarkdown(item.answer, { baseUrl: options.imageBaseUrl }),
      }));
    if (items.length > 0) {
      faq = { title: config.faqTitle.trim() || null, items };
    }
  }

  if (!trust && !faq) return null;
  return { trust, faq };
}
