import { renderMarkdown } from '../pages/markdown';
import { productImageSources, type ImageDelivery } from '../products/image';
import type { ParsedProductStory } from '../settings/productStory';
import { safeStoryHref, storyBlockRenders } from '../settings/productStory';
import type { ProductStoryBlockModel, StorefrontImage } from './models';

/** The story image is a half-width column, so ask for a landscape-friendly
 *  candidate rather than the catalog card's 384px. */
const STORY_IMAGE_SIZES = '(min-width: 1024px) 640px, 100vw';

export interface BuildProductStoryOptions {
  imageBaseUrl: string;
  delivery: ImageDelivery | undefined;
}

/**
 * Turn the stored document into what the default theme renders.
 *
 * Fails closed: absent, disabled, or invalid all produce no blocks, so a
 * corrupt row can never leave an empty heading, a broken image frame, or a
 * half-rendered section on every product page.
 */
export function buildProductStory(
  parsed: ParsedProductStory | null | undefined,
  options: BuildProductStoryOptions,
): ProductStoryBlockModel[] {
  if (!parsed || parsed.status !== 'valid' || !parsed.config.enabled) return [];

  const blocks: ProductStoryBlockModel[] = [];
  for (const block of parsed.config.blocks) {
    if (!storyBlockRenders(block)) continue;

    let image: StorefrontImage | null = null;
    if (block.imageKey) {
      const sources = productImageSources(block.imageKey, {
        baseUrl: options.imageBaseUrl,
        delivery: options.delivery,
        usage: 'detail',
        sizes: STORY_IMAGE_SIZES,
      });
      image = {
        src: sources.src,
        ...(sources.srcset ? { srcset: sources.srcset } : {}),
        ...(sources.sizes ? { sizes: sources.sizes } : {}),
        // Validation requires alt text whenever an image is stored; keep a
        // product-page-neutral fallback in case a row was hand-edited anyway.
        alt: block.imageAlt.trim() || block.title.trim(),
        // Below the purchase area: never the LCP candidate.
        priority: false,
      };
    }

    const link =
      block.linkText.trim() && safeStoryHref(block.linkHref)
        ? { text: block.linkText.trim(), href: block.linkHref.trim() }
        : null;

    blocks.push({
      eyebrow: block.eyebrow.trim() || null,
      title: block.title.trim() || null,
      bodyHtml: block.body.trim()
        ? renderMarkdown(block.body, { baseUrl: options.imageBaseUrl })
        : null,
      image,
      link,
    });
  }
  return blocks;
}
