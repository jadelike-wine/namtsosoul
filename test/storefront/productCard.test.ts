import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ProductCard from '../../src/design/ProductCard.astro';
import AltProductCard from './fixtures/product-card/AltProductCard.astro';
import {
  buildProductCard,
  type ProductCardOptions,
} from '../../src/features/storefront/productCard';
import { listCardImageAlts, type Product } from '../../src/features/products/db';
import type { D1Database } from '@cloudflare/workers-types';
import type { Category } from '../../src/features/categories/db';

const product = (overrides: Partial<Product> = {}): Product => ({
  id: 42,
  public_id: 'prod_k7m2qx8vn6',
  name: 'Sample Tee',
  slug: 'sample-tee',
  description: null,
  short_description: null,
  tags: null,
  specs_json: null,
  design_story: null,
  price_cents: 2400,
  currency: 'usd',
  image_key: 'media/sample-tee.jpg',
  file_key: null,
  file_name: null,
  file_mime: null,
  file_size_bytes: null,
  stock: 7,
  active: 1,
  variant_label: null,
  weight_grams: null,
  requires_shipping: 1,
  related_ids: null,
  created_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

/** Currency is a required option: the builder is pure, so it cannot read the
 *  store config to guess one. Tests state it once here. */
const cardFor = (p: Product, options: Partial<ProductCardOptions> = {}) =>
  buildProductCard(p, { currency: 'usd', ...options });

const render = async (component: unknown, model: unknown) => {
  const container = await AstroContainer.create();
  // No request, no locals. If either template or StoreImage ever needs them,
  // this call is where the contract breaks.
  return container.renderToString(component as never, { props: { card: model } });
};

describe('buildProductCard', () => {
  it('exposes the public ID, never the row ID', () => {
    const card = cardFor(product());

    expect(card.id).toBe('prod_k7m2qx8vn6');
    expect(JSON.stringify(card)).not.toContain('42');
  });

  it('refuses a row without a public ID rather than leaking the row ID', () => {
    expect(() => cardFor(product({ public_id: null }))).toThrow(/no public_id/);
  });

  it('badges recently listed products, same 30-day window as home', () => {
    const now = new Date('2026-12-28T00:00:00Z');
    expect(cardFor(product({ created_at: '2026-12-20 00:00:00' }), { now }).badge).toBe('New');
    expect(cardFor(product({ created_at: '2026-12-20 00:00:00' }), { now, locale: 'zh-CN' }).badge).toBe('新品');
    expect(cardFor(product({ created_at: '2026-11-01 00:00:00' }), { now }).badge).toBeUndefined();
    expect(cardFor(product({ created_at: 'not-a-date' }), { now }).badge).toBeUndefined();
  });

  it('flags service products for the catalog label, physical ones not', () => {
    expect(cardFor(product()).serviceProduct).toBe(false);
    expect(cardFor(product({ requires_shipping: 0 })).serviceProduct).toBe(true);
    expect(
      cardFor(product({ slug: 'butter-lamps-offered-at-jokhang-temple' })).serviceProduct,
    ).toBe(true);
  });

  it('reports availability as a boolean, never a count', () => {
    expect(cardFor(product({ stock: 7 })).inStock).toBe(true);
    expect(cardFor(product({ stock: 3 })).inStock).toBe(true); // low, still purchasable
    expect(cardFor(product({ stock: 0 })).inStock).toBe(false);

    // The quantity must not survive into the model in any form. Asserted on the
    // shape rather than the serialized string: public IDs contain digits, so a
    // substring check quietly matches the wrong thing.
    const card = cardFor(product({ stock: 7 }));
    expect(Object.keys(card)).not.toContain('stock');
    expect(Object.values(card)).not.toContain(7);
  });

  it('resolves original delivery to a plain URL with no ladder', () => {
    const { image } = cardFor(product(), { delivery: 'original' });

    expect(image.src).toBe('/images/media/sample-tee.jpg');
    expect(image.srcset).toBeUndefined();
  });

  it('resolves cloudflare delivery into a real srcset', () => {
    const { image } = cardFor(product(), {
      delivery: 'cloudflare',
      baseUrl: 'https://img.example.com',
      sizes: '(min-width: 1024px) 352px, 50vw',
    });

    expect(image.srcset).toContain('/cdn-cgi/image/');
    expect(image.srcset).toContain('384w');
    expect(image.sizes).toBe('(min-width: 1024px) 352px, 50vw');
    // The key itself must not survive into the model.
    expect(image.src).not.toBe('media/sample-tee.jpg');
  });

  it('uses the authored card image alt when the loader read one', () => {
    expect(cardFor(product(), { imageAlt: '  Woven bracelet on slate  ' }).image.alt).toBe(
      'Woven bracelet on slate',
    );
  });

  it('falls back to the localized product name when alt is missing or blank', () => {
    const zh = product({ name_zh: '样品手链' });
    expect(cardFor(zh, { locale: 'zh-CN' }).image.alt).toBe('样品手链');
    expect(cardFor(zh, { locale: 'zh-CN', imageAlt: '   ' }).image.alt).toBe('样品手链');
    expect(cardFor(product(), { imageAlt: null }).image.alt).toBe('Sample Tee');
  });

  it('falls back to the placeholder when a product has no image', () => {
    expect(cardFor(product({ image_key: null })).image.src).toBe('/placeholder.png');
  });

  it('gives the priority image the wider fallback candidate', () => {
    const options = { delivery: 'cloudflare' as const, baseUrl: 'https://img.example.com' };
    const lazy = cardFor(product(), options).image;
    const lcp = cardFor(product(), { ...options, priority: true }).image;

    expect(lazy.src).toContain('width=384');
    expect(lcp.src).toContain('width=768');
    expect(lcp.priority).toBe(true);
  });
});

describe('listCardImageAlts', () => {
  it('matches the card image key, keeps the first authored alt, skips the rest', async () => {
    const queries: string[] = [];
    const db = {
      prepare: (sql: string) => {
        queries.push(sql);
        return {
          bind: () => ({
            all: async () => ({
              results: [
                { product_id: 1, alt: ' First ' },
                { product_id: 1, alt: 'Duplicate row' },
                { product_id: 2, alt: 'Second product' },
              ],
            }),
          }),
        };
      },
    } as unknown as D1Database;

    const alts = await listCardImageAlts(db, [1, 2, 3]);

    expect(alts).toEqual(new Map([[1, 'First'], [2, 'Second product']]));
    expect(alts.has(3)).toBe(false); // no gallery row / no authored alt
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('pi.image_key = p.image_key');
    expect(queries[0]).toContain("TRIM(pi.alt) <> ''");
  });

  it('makes no query for an empty product list', async () => {
    const db = { prepare: () => { throw new Error('must not query'); } } as unknown as D1Database;
    await expect(listCardImageAlts(db, [])).resolves.toEqual(new Map());
  });
});

describe('the store-owned product card', () => {
  it('renders from props alone', async () => {
    const html = await render(ProductCard, cardFor(product()));

    expect(html).toContain('href="/products/sample-tee"');
    expect(html).toContain('Sample Tee');
    expect(html).toContain('$24.00');
  });

  it('never publishes a stock count, in or out of stock', async () => {
    // Deliberately NOT asserting the words "Sold out" or an opacity class: this
    // suite has to pass for a redesign that rewords and restyles everything.
    // The default template's exact copy is pinned by the extraction baselines.
    const soldOut = await render(ProductCard, cardFor(product({ stock: 0 })));
    const inStock = await render(ProductCard, cardFor(product({ stock: 7 })));

    for (const html of [soldOut, inStock]) {
      expect(html).not.toMatch(/\b7 (left|remaining|in stock)\b/i);
      expect(html).not.toMatch(/data-stock=/);
    }
    // Availability must still be *expressible* — the two states cannot render
    // identically, or a shopper cannot tell them apart.
    expect(soldOut).not.toBe(inStock);
  });

  it('renders the New badge, with sold-out taking precedence', async () => {
    const now = new Date('2026-12-28T00:00:00Z');
    const fresh = await render(ProductCard, cardFor(product({ created_at: '2026-12-20 00:00:00' }), { now }));
    expect(fresh).toContain('card-new');
    expect(fresh).toContain('New');
    const freshSoldOut = await render(
      ProductCard,
      cardFor(product({ created_at: '2026-12-20 00:00:00', stock: 0 }), { now }),
    );
    expect(freshSoldOut).toContain('card-soldout');
    expect(freshSoldOut).not.toContain('card-new');
  });

  it('emits eager/high only for the LCP card', async () => {
    const lazy = await render(ProductCard, cardFor(product()));
    const lcp = await render(ProductCard, cardFor(product(), { priority: true }));

    expect(lazy).toContain('loading="lazy"');
    expect(lazy).toContain('fetchpriority="auto"');
    expect(lcp).toContain('loading="eager"');
    expect(lcp).toContain('fetchpriority="high"');
  });

  it('renders the From prefix only when variant prices vary', async () => {
    const plain = await render(ProductCard, cardFor(product()));
    expect(plain).not.toContain('From ');
    expect(plain).toContain('$24.00');

    const varying = await render(
      ProductCard,
      cardFor(product(), {
        variantSummary: {
          product_id: 42,
          price_cents: 2400,
          compare_at_cents: null,
          price_varies: true,
          in_stock: true, low_stock: false,
        },
      }),
    );
    expect(varying).toContain('From ');
    expect(varying).toContain('$24.00');
  });

  it('never fades the LCP image', async () => {
    // An opacity:0 element is not a valid LCP candidate, so fading a priority
    // image would undo the head start `priority` just bought.
    const lcp = await render(ProductCard, cardFor(product(), { priority: true }));

    expect(lcp).not.toContain('data-image-fade');
  });
});

describe('card chips', () => {
  const category = (over: Partial<Category> & { id: number }): Category => ({
    name: `Category ${over.id}`,
    slug: `category-${over.id}`,
    parent_id: null,
    public_id: null,
    image_key: null,
    description: null,
    created_at: '2026-01-01',
    ...over,
  });
  const tree = [
    category({ id: 1, name: 'Bracelets', slug: 'bracelets' }),
    category({ id: 2, name: 'Turquoise Bracelets', slug: 'turquoise-bracelets', parent_id: 1 }),
    category({ id: 3, name: 'Rings', slug: 'rings' }),
  ];

  it('shows category names before material tags, most specific category first', () => {
    const card = cardFor(product({ tags: 'Turquoise, Handwoven' }), {
      categories: [tree[0]!, tree[1]!],
      categoryTree: tree,
    });

    expect(card.chips).toEqual(['Turquoise Bracelets', 'Bracelets', 'Turquoise', 'Handwoven']);
  });

  it('keeps at most two categories but every material tag', () => {
    const card = cardFor(product({ tags: 'Turquoise, Cotton Cord, Handwoven' }), {
      categories: [tree[0]!, tree[1]!, tree[2]!],
      categoryTree: tree,
    });

    expect(card.chips).toEqual([
      'Turquoise Bracelets',
      'Rings',
      'Turquoise',
      'Cotton Cord',
      'Handwoven',
    ]);
  });

  it('drops a material tag that repeats a category chip (case-insensitively)', () => {
    const card = cardFor(product({ tags: 'bracelets, Turquoise' }), {
      categories: [tree[1]!, tree[0]!],
      categoryTree: tree,
    });

    expect(card.chips).toEqual(['Turquoise Bracelets', 'Bracelets', 'Turquoise']);
  });

  it('has no chips for a product with neither categories nor tags', () => {
    expect(cardFor(product()).chips).toEqual([]);
  });

  it('renders the outlined chips row when the product has chips', async () => {
    const html = await render(
      ProductCard,
      cardFor(product({ tags: 'Turquoise, Handwoven' }), {
        categories: [tree[1]!, tree[0]!],
        categoryTree: tree,
      }),
    );

    expect(html).toContain('data-card-chips');
    expect(html).toContain('Turquoise Bracelets');
    expect(html).toContain('Bracelets');
    expect(html).toContain('Turquoise');
    expect(html).toContain('Handwoven');
    expect(html).toContain('border-faint');
  });

  it('renders no chips row at all when the product has neither tags nor categories', async () => {
    const html = await render(ProductCard, cardFor(product()));

    expect(html).not.toContain('data-card-chips');
    expect(html).not.toContain('border-faint');
  });

  it('escapes chip text as plain text, never markup', async () => {
    const html = await render(
      ProductCard,
      cardFor(product({ tags: '<b>Not markup</b>' })),
    );

    expect(html).toContain('&lt;b&gt;Not markup&lt;/b&gt;');
    expect(html).not.toContain('<b>Not markup</b>');
  });
});

describe('an independently authored card', () => {
  it('satisfies the same contract with different anatomy', async () => {
    const html = await render(AltProductCard, cardFor(product({ stock: 0 })));

    expect(html).toContain('<figure>');
    expect(html).toContain('Sold out');
    expect(html).toContain('href="/products/sample-tee"');
    // Structurally different from the default, which is the point.
    expect(html).not.toContain('reveal group');
  });
});
