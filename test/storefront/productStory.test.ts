import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ProductDetail from '../../src/themes/default/ProductDetail.astro';
import MarketProductDetail from '../../src/themes/market/ProductDetail.astro';
import StudioProductDetail from '../../src/themes/studio/ProductDetail.astro';
import type {
  ProductDetailModel,
  ProductPurchaseModel,
  ProductStoryBlockModel,
} from '../../src/features/storefront/models';

/**
 * The lower "brand & craft" section of the default product page.
 *
 * It is fed by ONE store-wide document, so these tests cover the presentation
 * contract: present when configured, absent when not, image/text/link rendered
 * as authored, and the other two themes untouched by the additive field.
 *
 * Default is imported by path, not through `#theme`: the section is a design
 * this theme opts into (the last case asserts market and studio ignore the
 * field entirely), so a THEME=market run must still be exercised against the
 * template these assertions describe.
 */

const purchase = (): ProductPurchaseModel => ({
  productId: 'prod_k7m2qx8vn6',
  cartAction: '/api/cart',
  expressAction: '/express',
  hasOptions: false,
  soldOut: false,
  showAddToCart: true,
  showBuyNow: true,
  variantLabel: null,
  variants: [],
  extras: [],
  maxQty: 99,
  noteMaxLength: 300,
});

const detail = (overrides: Partial<ProductDetailModel> = {}): ProductDetailModel => ({
  id: 'prod_k7m2qx8vn6',
  name: 'Sample Bracelet',
  description: 'A bracelet.',
  descriptionHtml: '<p>A bracelet.</p>',
  formattedPrice: '$24.00',
  priceCents: 2400,
  currency: 'usd',
  priceVaries: false,
  soldOut: false,
  lowStock: false,
  digitalDelivery: false,
  categories: [{ text: 'Bracelets', href: '/categories/bracelets' }],
  images: [],
  heroImage: { src: '/images/bracelet.jpg', alt: 'Sample Bracelet', priority: true },
  related: [],
  backHref: '/',
  error: null,
  ...overrides,
});

const story = (): ProductStoryBlockModel[] => [
  {
    eyebrow: 'Craft',
    title: 'Made to be kept',
    bodyHtml: '<p>Every day is a chance to wear it.</p>',
    image: { src: '/images/craft.jpg', alt: 'Hands weaving coloured cord', priority: false },
    link: { text: 'Care notes', href: '/pages/care' },
  },
  {
    eyebrow: 'The house',
    title: 'A view from the plateau',
    bodyHtml: '<p>Deep mineral colour and worn metal.</p>',
    image: null,
    link: null,
  },
];

const render = async (component: unknown, props: Record<string, unknown>) => {
  const container = await AstroContainer.create();
  return container.renderToString(component as never, { props });
};

describe('the product story section', () => {
  it('renders every configured block with a real heading, image alt, and link', async () => {
    const html = await render(ProductDetail, { model: detail({ story: story() }), purchase: purchase() });

    expect(html).toContain('class="product-story"');
    // Astro appends scope attributes to the tag, so assert on the content.
    expect(html).toMatch(/<h2 class="story-title"[^>]*>Made to be kept<\/h2>/);
    expect(html).toMatch(/<h2 class="story-title"[^>]*>A view from the plateau<\/h2>/);
    expect(html).toContain('src="/images/craft.jpg"');
    expect(html).toContain('alt="Hands weaving coloured cord"');
    expect(html).toContain('href="/pages/care"');
    expect(html).toContain('Care notes');
    expect(html).toContain('Every day is a chance to wear it.');
    // Image-first / text-first alternation is a data attribute, not an inline style.
    expect(html).toContain('data-layout="image-first"');
    expect(html).toContain('data-layout="text-first"');
  });

  it('does not render an empty section shell when nothing is configured', async () => {
    for (const storyValue of [[], undefined]) {
      const html = await render(ProductDetail, {
        model: detail({ story: storyValue as ProductStoryBlockModel[] | undefined }),
        purchase: purchase(),
      });
      expect(html).not.toContain('class="product-story"');
      expect(html).not.toContain('story-title');
    }
  });

  it('renders a text-only block without an empty image frame', async () => {
    const html = await render(ProductDetail, {
      model: detail({ story: [story()[1]!] }),
      purchase: purchase(),
    });
    expect(html).toContain('A view from the plateau');
    expect(html).not.toContain('<figure class="story-media">');
  });

  it('keeps the related products after the story, not inside it', async () => {
    const html = await render(ProductDetail, {
      model: detail({
        story: [story()[0]!],
        related: [
          {
            id: 'prod_k7m2qx8vn7',
            name: 'Other bracelet',
            href: '/products/other',
            image: { src: '/images/other.jpg', alt: 'Other bracelet', priority: false },
            formattedPrice: '$30.00',
            inStock: true,
          },
        ],
      }),
      purchase: purchase(),
    });
    expect(html.indexOf('class="product-story"')).toBeLessThan(html.indexOf('class="product-related"'));
  });

  it('leaves the market and studio product pages byte-for-byte ignoring the new field', async () => {
    for (const theme of [MarketProductDetail, StudioProductDetail]) {
      const html = await render(theme, { model: detail({ story: story() }), purchase: purchase() });
      expect(html).not.toContain('story-title');
      expect(html).not.toContain('/images/craft.jpg');
    }
  });
});
