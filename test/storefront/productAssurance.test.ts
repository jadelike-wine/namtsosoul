import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ProductDetail from '../../src/themes/default/ProductDetail.astro';
import MarketProductDetail from '../../src/themes/market/ProductDetail.astro';
import StudioProductDetail from '../../src/themes/studio/ProductDetail.astro';
import type {
  ProductAssuranceModel,
  ProductDetailModel,
  ProductPurchaseModel,
  ProductStoryBlockModel,
} from '../../src/features/storefront/models';

/**
 * The reassurance sections of the default product page.
 *
 * Both are fed by ONE store-wide document, so these tests pin the presentation
 * contract: order relative to the story/recommendations, each section's
 * independent visibility, native FAQ disclosure semantics, and that merchant
 * text is escaped while sanitized answer HTML is embedded.
 *
 * Default is imported by path, not through `#theme`: the sections are a design
 * this theme opts into (the last case asserts market and studio are untouched
 * by the field), so a THEME=market run must still be exercised against the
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

const assurance = (overrides: Partial<ProductAssuranceModel> = {}): ProductAssuranceModel => ({
  trust: {
    title: 'What to expect',
    items: [
      { icon: 'shipping', title: 'Sent from the studio', body: 'Orders leave in two to three working days.' },
      { icon: 'care', title: 'Care notes', body: 'Keep the piece dry.' },
    ],
  },
  faq: {
    title: 'Questions',
    items: [
      { question: 'Can I combine orders?', answerHtml: '<p>Yes — <strong>when placed together</strong>.</p>' },
      { question: 'Do you gift wrap?', answerHtml: '<p>Ask before ordering.</p>' },
    ],
  },
  ...overrides,
});

const story = (): ProductStoryBlockModel[] => [
  {
    eyebrow: 'Craft',
    title: 'Made to be kept',
    bodyHtml: '<p>Every day is a chance to wear it.</p>',
    image: null,
    link: null,
  },
];

const related = [
  {
    id: 'prod_k7m2qx8vn7',
    name: 'Other bracelet',
    href: '/products/other',
    image: { src: '/images/other.jpg', alt: 'Other bracelet', priority: false },
    formattedPrice: '$30.00',
    inStock: true,
  },
];

const render = async (component: unknown, props: Record<string, unknown>) => {
  const container = await AstroContainer.create();
  return container.renderToString(component as never, { props });
};

const renderDetail = async (model: ProductDetailModel) =>
  render(ProductDetail, { model, purchase: purchase() });

describe('the product trust cards', () => {
  it('renders the heading, one card per item, and a decorative icon', async () => {
    const html = await renderDetail(detail({ assurance: assurance() }));

    expect(html).toContain('class="product-trust"');
    expect(html).toMatch(/<h2 class="assurance-heading"[^>]*>What to expect<\/h2>/);
    expect(html).toContain('Sent from the studio');
    expect(html).toContain('Orders leave in two to three working days.');
    expect(html).toContain('Care notes');
    // The icon is decoration: hidden from assistive tech, no title to announce.
    const icon = html.match(/<svg[^>]*class="[^"]*assurance-icon[^"]*"[^>]*>/)?.[0] ?? '';
    expect(icon).toContain('aria-hidden="true"');
    expect(icon).toContain('focusable="false"');
    expect(icon).not.toContain('<title');
  });

  it('omits the heading when the merchant left it blank, keeping the cards', async () => {
    const html = await renderDetail(
      detail({
        assurance: assurance({
          trust: { title: null, items: assurance().trust!.items },
          faq: { title: null, items: assurance().faq!.items },
        }),
      }),
    );
    expect(html).not.toContain('assurance-heading');
    expect(html).not.toContain('>What to expect</h2>');
    expect(html).toContain('Sent from the studio');
  });

  it('escapes card text as plain text, never markup', async () => {
    const html = await renderDetail(
      detail({
        assurance: assurance({
          trust: { title: null, items: [{ icon: 'general', title: '<b>Bold</b>', body: '<i>Italic</i>' }] },
        }),
      }),
    );
    expect(html).toContain('&lt;b&gt;Bold&lt;/b&gt;');
    expect(html).toContain('&lt;i&gt;Italic&lt;/i&gt;');
    expect(html).not.toContain('<b>Bold</b>');
  });
});

describe('the product FAQ', () => {
  it('uses native details/summary and opens only the first item by default', async () => {
    const html = await renderDetail(detail({ assurance: assurance() }));

    expect(html).toContain('class="product-faq"');
    const rows = html.match(/<details[^>]*class="[^"]*faq-item[^"]*"[^>]*>/g) ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('open');
    expect(rows[1]).not.toContain('open');
    // Scoped to the FAQ: the product page's own disclosures also use <summary>.
    expect((html.match(/class="faq-item"/g) ?? []).length).toBe(2);
    expect(html).toContain('Can I combine orders?');
    expect(html).toContain('<strong>when placed together</strong>');
    // No scripted accordion: no fake buttons and no aria-expanded state to lie.
    expect(html).not.toContain('aria-expanded');
  });

  it('keeps the authored question/answer order and drops no pair', async () => {
    const html = await renderDetail(
      detail({
        assurance: assurance({
          faq: {
            title: null,
            items: [
              { question: 'First?', answerHtml: '<p>One.</p>' },
              { question: 'Second?', answerHtml: '<p>Two.</p>' },
              { question: 'Third?', answerHtml: '<p>Three.</p>' },
            ],
          },
        }),
      }),
    );
    expect(html.indexOf('First?')).toBeLessThan(html.indexOf('Second?'));
    expect(html.indexOf('Second?')).toBeLessThan(html.indexOf('Third?'));
    expect((html.match(/class="faq-item"/g) ?? []).length).toBe(3);
  });

  it('escapes the question and embeds only sanitized answer HTML', async () => {
    const html = await renderDetail(
      detail({
        assurance: assurance({
          faq: {
            title: null,
            items: [{ question: '<b>Q?</b>', answerHtml: '<p>Safe <em>answer</em>.</p>' }],
          },
        }),
      }),
    );
    expect(html).toContain('&lt;b&gt;Q?&lt;/b&gt;');
    expect(html).not.toContain('<b>Q?</b>');
    expect(html).toContain('<em>answer</em>');
  });
});

describe('section visibility', () => {
  it('renders nothing at all when the model has no assurance content', async () => {
    for (const value of [undefined, null, { trust: null, faq: null }]) {
      const html = await renderDetail(detail({ assurance: value as ProductAssuranceModel | null | undefined }));
      expect(html).not.toContain('product-trust');
      expect(html).not.toContain('product-faq');
      expect(html).not.toContain('assurance-heading');
    }
  });

  it('lets the trust cards and the FAQ show independently', async () => {
    const trustOnly = await renderDetail(detail({ assurance: { trust: assurance().trust, faq: null } }));
    expect(trustOnly).toContain('product-trust');
    expect(trustOnly).not.toContain('product-faq');

    const faqOnly = await renderDetail(detail({ assurance: { trust: null, faq: assurance().faq } }));
    expect(faqOnly).not.toContain('product-trust');
    expect(faqOnly).toContain('product-faq');
  });

  it('sits after the story and before the recommendations', async () => {
    const html = await renderDetail(
      detail({ story: story(), assurance: assurance(), related }),
    );
    const storyAt = html.indexOf('product-story');
    const trustAt = html.indexOf('product-trust');
    const faqAt = html.indexOf('product-faq');
    const relatedAt = html.indexOf('product-related');

    expect(storyAt).toBeGreaterThan(-1);
    expect(trustAt).toBeGreaterThan(storyAt);
    expect(faqAt).toBeGreaterThan(trustAt);
    expect(relatedAt).toBeGreaterThan(faqAt);
  });

  it('leaves the market and studio product pages untouched by the new field', async () => {
    for (const theme of [MarketProductDetail, StudioProductDetail]) {
      const html = await render(theme, { model: detail({ assurance: assurance() }), purchase: purchase() });
      expect(html).not.toContain('product-trust');
      expect(html).not.toContain('product-faq');
      expect(html).not.toContain('Sent from the studio');
    }
  });
});
