import { beforeEach, describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import type { D1Database } from '@cloudflare/workers-types';
import type { Category } from '../../src/features/categories/db';
import type { Product } from '../../src/features/products/db';
import Home from '../../src/design/Home.astro';
import type { HomeModel } from '../../src/features/storefront/models';

const mocks = vi.hoisted(() => ({
  listProducts: vi.fn(),
  listSelectionCandidates: vi.fn(),
  variantSummaries: vi.fn(),
  listNewDropsImages: vi.fn(),
  listCardImageAlts: vi.fn(),
  listCategories: vi.fn(),
  categoriesForProducts: vi.fn(),
  getPublishedPageBySlug: vi.fn(),
}));

vi.mock('../../src/features/products/db', () => ({
  listProducts: mocks.listProducts,
  listSelectionCandidates: mocks.listSelectionCandidates,
  listNewDropsImages: mocks.listNewDropsImages,
  listCardImageAlts: mocks.listCardImageAlts,
}));
vi.mock('../../src/features/products/styles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/features/products/styles')>();
  return { ...actual, variantSummaries: mocks.variantSummaries };
});
vi.mock('../../src/features/categories/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/features/categories/db')>();
  return {
    ...actual,
    listCategories: mocks.listCategories,
    categoriesForProducts: mocks.categoriesForProducts,
  };
});
vi.mock('../../src/features/pages/db', () => ({
  getPublishedPageBySlug: mocks.getPublishedPageBySlug,
}));

const { loadHomeModel, selectorBadge, selectionReason } = await import('../../src/features/storefront/home');
const { buildProductCard } = await import('../../src/features/storefront/productCard');

const product = (n: number, overrides: Partial<Product> = {}): Product => ({
  id: n,
  public_id: `prod_home00000${n}`,
  name: `Home Product ${n}`,
  slug: `home-product-${n}`,
  description: null,
  short_description: null,
  tags: null,
  specs_json: null,
  design_story: null,
  price_cents: 1000 + n,
  currency: 'usd',
  image_key: `media/home-${n}.jpg`,
  file_key: null,
  file_name: null,
  file_mime: null,
  file_size_bytes: null,
  stock: 5,
  active: 1,
  variant_label: null,
  weight_grams: null,
  requires_shipping: 1,
  related_ids: null,
  created_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

const category = (over: Partial<Category> & { id: number }): Category => ({
  name: `Collection ${over.id}`,
  slug: `collection-${over.id}`,
  parent_id: null,
  public_id: `cat_home00000${over.id}`,
  image_key: null,
  description: null,
  created_at: '2026-01-01',
  ...over,
});

const renderHome = async (model: HomeModel) => {
  const container = await AstroContainer.create();
  return container.renderToString(Home as never, { props: { model } });
};

const cardFor = (p: Product, priority = false) =>
  buildProductCard(p, { currency: 'usd', priority });

const homeModel = (overrides: Partial<HomeModel> = {}): HomeModel => ({
  hero: {
    image: { src: '/images/media/hero.jpg', alt: 'Hero', priority: true },
    layout: 'split',
  },
  collections: [],
  products: [cardFor(product(1, { image_key: 'media/home-1.jpg' }))],
  selection: [],
  brandLink: null,
  ...overrides,
});

describe('loadHomeModel', () => {
  beforeEach(() => {
    mocks.listProducts.mockReset();
    mocks.listSelectionCandidates.mockReset();
    mocks.listSelectionCandidates.mockImplementation(async () => (await mocks.listProducts.mock.results.at(-1)?.value) ?? []);
    mocks.variantSummaries.mockReset();
    mocks.variantSummaries.mockImplementation(async (_db: unknown, products: Product[]) =>
      new Map(products.map((p) => [p.id, {
        product_id: p.id,
        price_cents: p.price_cents,
        compare_at_cents: p.compare_at_cents ?? null,
        price_varies: false,
        in_stock: p.stock > 0,
      }])),
    );
    mocks.listNewDropsImages.mockReset();
    mocks.listNewDropsImages.mockResolvedValue(new Map());
    mocks.listCardImageAlts.mockReset();
    mocks.listCardImageAlts.mockResolvedValue(new Map());
    mocks.listCategories.mockReset();
    mocks.categoriesForProducts.mockReset();
    mocks.getPublishedPageBySlug.mockReset();
    mocks.categoriesForProducts.mockResolvedValue(new Map());
    mocks.listCategories.mockResolvedValue([]);
    mocks.getPublishedPageBySlug.mockResolvedValue(null);
  });

  const options = { imageBaseUrl: '', currency: 'usd' };

  it('uses a selected lifestyle image only for NEW DROPS and falls back to the cover', async () => {
    mocks.listProducts.mockResolvedValue([product(1), product(2)]);
    mocks.listNewDropsImages.mockResolvedValue(new Map([[1, {
      product_id: 1, image_key: 'media/worn.jpg', alt: 'Worn bracelet',
    }]]));
    const model = await loadHomeModel({} as D1Database, options);
    expect(model.products[0].image.src).toBe('/images/media/home-1.jpg');
    expect(model.products[0].drops?.large).toMatchObject({ src: '/images/media/worn.jpg', alt: 'Worn bracelet' });
    expect(model.products[1].drops?.large.src).toBe('/images/media/home-2.jpg');
    const html = await renderHome(model);
    expect(html).toMatch(/class="ps-large"[^>]*>[\s\S]*?src="\/images\/media\/worn.jpg"/);
    expect(html).toMatch(/class="ps-small"[^>]*>[\s\S]*?src="\/images\/media\/home-1.jpg"/);
  });

  it('resizes the priority hero and all carousel slots in home-only delivery', async () => {
    mocks.listProducts.mockResolvedValue([product(1), product(2), product(3), product(4), product(5), product(6)]);
    mocks.listNewDropsImages.mockResolvedValue(new Map([[1, {
      product_id: 1, image_key: 'media/worn.jpg', alt: 'Worn bracelet',
    }]]));
    const model = await loadHomeModel({} as D1Database, {
      ...options,
      imageBaseUrl: 'https://images.example.com',
      delivery: 'cloudflare-home',
      categoryTree: [],
    });
    expect(mocks.listCategories).not.toHaveBeenCalled();
    expect(mocks.categoriesForProducts).not.toHaveBeenCalled();
    expect(model.hero?.image).toMatchObject({
      src: expect.stringContaining('/cdn-cgi/image/width=768,'),
      srcset: expect.stringContaining('media/home-1.jpg 512w'),
      sizes: expect.stringContaining('(min-width: 768px) calc(42.5vw - 24px)'),
      alt: 'Home Product 1',
      priority: true,
    });

    const first = model.products[0].drops!;
    const second = model.products[1].drops!;
    expect(first.large.srcset).toContain('media/worn.jpg 1536w');
    expect(first.large.sizes).toContain('653px');
    expect(second.large.srcset).toContain('media/home-2.jpg 1536w');
    expect(first.small.srcset).toBe(first.thumbnail.srcset);
    expect(first.small.sizes).not.toBe(first.thumbnail.sizes);
    expect(first.thumbnail.src).toBe('https://images.example.com/media/home-1.jpg');
    expect(first.thumbnail.srcset).toContain('width=224,fit=scale-down,format=auto,quality=82,onerror=redirect/');
    expect(first.thumbnail.srcset).toContain('media/home-1.jpg 768w');
    expect(first.thumbnail.srcset).not.toContain('1536w');

    const html = await renderHome(model);
    expect(html.match(/class="ps-choice"/g)).toHaveLength(6);
    expect(html.match(/loading="lazy"/g)).toHaveLength(18);
    expect(html.match(/loading="eager" fetchpriority="high"/g)).toHaveLength(1);
    expect(html).toMatch(/<img[^>]*\/cdn-cgi\/image\/width=768,[^>]*class="hero-img"[^>]*loading="eager" fetchpriority="high"/);
    expect(html).toContain('sizes="auto, (min-width: 72rem) 210px');
  });

  it('splits NEW DROPS from KAILASH SELECTION with featured tags first', async () => {
    // Independent pools: NEW DROPS is the newest six; SELECTION is queried
    // separately, featured-tagged first, then newest backfill, excluding
    // NEW DROPS and the sold-out row 8. No product appears in both sections.
    const rows = Array.from({ length: 14 }, (_, i) => product(i + 1));
    rows[10] = product(11, { tags: 'turquoise, featured' });
    rows[7] = product(8, { stock: 0 });
    mocks.listProducts.mockResolvedValue(rows);
    const model = await loadHomeModel({} as D1Database, options);
    expect(mocks.listProducts).toHaveBeenCalledWith(expect.anything(), 60);
    expect(mocks.listSelectionCandidates).toHaveBeenCalledWith(expect.anything(), [], 60);
    expect(model.products.map((card) => card.name)).toEqual([
      'Home Product 1', 'Home Product 2', 'Home Product 3',
      'Home Product 4', 'Home Product 5', 'Home Product 6',
    ]);
    expect(model.selection.map((card) => card.name)).toEqual([
      'Home Product 11', 'Home Product 7', 'Home Product 9',
      'Home Product 10', 'Home Product 12', 'Home Product 13',
    ]);
    const html = await renderHome(model);
    expect(html).toContain('id="home-new-drops"');
    expect(html).toContain('id="home-selection"');
    expect(html).toContain('Kailash selection');
    // Both sections are ProductSelector instances: 6 chooser thumbs each.
    expect(html.match(/class="ps-choice"/g)).toHaveLength(12);
    expect(html).toContain('href="/products/home-product-11"');
  });

  it('orders SELECTION configured picks, then tagged, then newest backfill', async () => {
    const rows = Array.from({ length: 16 }, (_, i) => product(i + 1));
    rows[12] = product(13, { tags: 'selection' });
    rows[14] = product(15, { tags: '精选' });
    mocks.listProducts.mockResolvedValue(rows);
    const model = await loadHomeModel({} as D1Database, {
      ...options,
      selectionProductIds: [16, 2, 14],
    });
    // 16 and 14 are configured (2 is already in NEW DROPS, excluded);
    // tagged 13/15 follow in newest-first order; backfill is newest-first.
    expect(mocks.listSelectionCandidates).toHaveBeenCalledWith(expect.anything(), [16, 2, 14], 60);
    expect(model.selection.map((card) => card.name)).toEqual([
      'Home Product 16', 'Home Product 14', 'Home Product 13',
      'Home Product 15', 'Home Product 7', 'Home Product 8',
    ]);
  });

  it('skips sold-out and service products in both sections and backfills', async () => {
    const rows = Array.from({ length: 16 }, (_, i) => product(i + 1));
    rows[0] = product(1, { stock: 0 });
    rows[1] = product(2, { slug: 'butter-lamps-offered-at-jokhang-temple' });
    rows[2] = product(3, { requires_shipping: 0 });
    rows[8] = product(9, { stock: 0, tags: 'featured' });
    mocks.listProducts.mockResolvedValue(rows);
    const model = await loadHomeModel({} as D1Database, options);
    expect(model.products.map((card) => card.name)).toEqual([
      'Home Product 4', 'Home Product 5', 'Home Product 6',
      'Home Product 7', 'Home Product 8', 'Home Product 10',
    ]);
    // Featured-but-sold-out 9 is skipped, not padded in.
    expect(model.selection.map((card) => card.name)).toEqual([
      'Home Product 11', 'Home Product 12', 'Home Product 13',
      'Home Product 14', 'Home Product 15', 'Home Product 16',
    ]);
    expect(model.products.every((card) => card.inStock)).toBe(true);
    expect(model.selection.every((card) => card.inStock)).toBe(true);
  });

  it('passes through lowest purchasable price, From marker, and compare-at', async () => {
    const rows = [product(1), product(2)];
    mocks.listProducts.mockResolvedValue(rows);
    mocks.variantSummaries.mockImplementation(async (_db: unknown, products: Product[]) =>
      new Map(products.map((p) => [p.id, p.id === 1
        ? { product_id: 1, price_cents: 3800, compare_at_cents: 5000, price_varies: true, in_stock: true, low_stock: false }
        : { product_id: 2, price_cents: 2000, compare_at_cents: null, price_varies: false, in_stock: true, low_stock: false }])),
    );
    const model = await loadHomeModel({} as D1Database, options);
    expect(model.products[0]).toMatchObject({
      formattedPrice: '$38.00',
      priceCents: 3800,
      compareAtCents: 5000,
      priceVaries: true,
      price: { formatted: 'From $38.00', compareAtFormatted: '$50.00', fromPrice: true },
    });
    expect(model.products[1]?.price).toEqual({ formatted: '$20.00', fromPrice: false });
    expect(model.products[0]?.drops?.large.src).toBe('/images/media/home-1.jpg');
  });

  it('badges only recent NEW DROPS and reasons only SELECTION from product data', async () => {
    const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const rows = Array.from({ length: 12 }, (_, i) => product(i + 1));
    rows[0] = product(1, { created_at: recent });
    rows[1] = product(2, { created_at: '2020-01-01 00:00:00' });
    rows[6] = product(7, {
      created_at: recent,
      tags: 'featured, Turquoise',
      specs_json: JSON.stringify([
        { name: 'Material', value: 'Turquoise' },
        { name: 'Craft', value: 'Handwoven' },
        { name: 'Size', value: 'Adjustable' },
      ]),
    });
    rows[7] = product(8, { tags: 'selection, Cotton Cord, Lava Stone, Extra' });
    rows[8] = product(9, { tags: 'featured' });
    mocks.listProducts.mockResolvedValue(rows);
    const model = await loadHomeModel({} as D1Database, options);
    expect(model.products[0]?.badge).toBe('New');
    expect(model.products[0]?.selectionReason).toBeUndefined();
    expect(model.products[1]?.badge).toBeUndefined();
    // Recent but in SELECTION: no badge; reason from material/craft specs.
    expect(model.selection[0]?.badge).toBeUndefined();
    expect(model.selection[0]?.selectionReason).toBe('Turquoise · Handwoven');
    // No specs: up to two material tags, curation tags excluded.
    expect(model.selection[1]?.selectionReason).toBe('Cotton Cord · Lava Stone');
    // Only a curation tag: no reliable source, nothing invented.
    expect(model.selection[2]?.selectionReason).toBeUndefined();
  });

  it('badge/reason helpers handle boundaries and bad data', () => {
    const now = new Date('2026-12-28T00:00:00Z');
    expect(selectorBadge({ created_at: '2026-11-28 00:00:00' }, 'en', now)).toBe('New');
    expect(selectorBadge({ created_at: '2026-11-27 23:59:59' }, 'en', now)).toBeUndefined();
    expect(selectorBadge({ created_at: '2026-12-27T00:00:00Z' }, 'zh-CN', now)).toBe('新品');
    expect(selectorBadge({ created_at: 'not-a-date' }, 'en', now)).toBeUndefined();
    expect(selectorBadge({ created_at: '2027-01-01 00:00:00' }, 'en', now)).toBeUndefined();
    expect(selectionReason({ tags: null, specs_json: 'not json' }, 'en')).toBeUndefined();
    expect(selectionReason({ tags: '精选', specs_json: null }, 'zh-CN')).toBeUndefined();
    expect(selectionReason({
      tags: null,
      specs_json: JSON.stringify([{ name: '材质', value: '绿松石', value_zh: '绿松石' }]),
    }, 'zh-CN')).toBe('绿松石');
  });

  it('resolves view-all hrefs from collections and falls back to the catalog without one', async () => {
    mocks.listProducts.mockResolvedValue([product(1), product(2)]);
    mocks.listCategories.mockResolvedValue([
      category({ id: 1, name: 'New Drops', slug: 'new-drops', product_count: 3 }),
      category({ id: 2, name: 'Featured', slug: 'featured', product_count: 2 }),
    ]);
    const withCollections = await loadHomeModel({} as D1Database, options);
    expect(withCollections.productsViewAllHref).toBe('/categories/new-drops');
    expect(withCollections.selectionViewAllHref).toBe('/categories/featured');

    mocks.listCategories.mockResolvedValue([]);
    const without = await loadHomeModel({} as D1Database, options);
    expect(without.productsViewAllHref).toBe('/products');
    expect(without.selectionViewAllHref).toBe('/products');
    const html = await renderHome(without);
    expect(html).toContain('href="/products"');
    // Closing shop CTA at the foot of the page, plus collection counts.
    expect(html).toContain('Shop all products');
  });

  it('renders no selection section when the catalog fits in NEW DROPS', async () => {
    mocks.listProducts.mockResolvedValue([product(1), product(2)]);
    const model = await loadHomeModel({} as D1Database, options);
    expect(model.selection).toEqual([]);
    const html = await renderHome(model);
    expect(html).not.toContain('id="home-selection"');
    expect(html).not.toContain('Kailash selection');
  });

  it('uses existing AVIF hero files directly with the same loading priority', async () => {
    mocks.listProducts.mockResolvedValue([product(1, { image_key: 'media/cover.avif' })]);
    const model = await loadHomeModel({} as D1Database, {
      ...options,
      imageBaseUrl: 'https://images.example.com',
      delivery: 'cloudflare-home',
    });
    expect(model.hero?.image).toEqual({
      src: 'https://images.example.com/media/cover.avif', alt: 'Home Product 1', priority: true,
    });
  });

  it('uses the first real product photo as a split hero when there is no banner', async () => {
    const first = product(1, { image_key: null });
    const second = product(2, { image_key: 'media/blue.jpg' });
    mocks.listProducts.mockResolvedValue([first, second, product(3)]);

    const model = await loadHomeModel({} as D1Database, options);

    expect(model.hero?.layout).toBe('split');
    expect(model.hero?.image.src).toBe('/images/media/blue.jpg');
    expect(model.hero?.image.alt).toBe('Home Product 2');
    expect(model.hero?.image.priority).toBe(true);
    // The hero owns the LCP slot; no featured card competes with it.
    expect(model.products.map((card) => card.image.priority)).toEqual([false, false, false]);
  });

  it('prefers an owned banner when the caller supplies one', async () => {
    mocks.listProducts.mockResolvedValue([product(1), product(2)]);

    const model = await loadHomeModel({} as D1Database, {
      ...options,
      heroImageKey: 'media/banner.jpg',
    });

    expect(model.hero).toMatchObject({
      layout: 'full-bleed',
      image: { src: '/images/media/banner.jpg', priority: true, alt: '' },
    });
    expect(model.products.map((card) => card.image.priority)).toEqual([false, false]);
  });

  it('returns no hero when nothing has media and hands priority to the first card', async () => {
    mocks.listProducts.mockResolvedValue([
      product(1, { image_key: null }),
      product(2, { image_key: '   ' }),
      product(3, { image_key: null }),
    ]);

    const model = await loadHomeModel({} as D1Database, options);

    expect(model.hero).toBeNull();
    expect(model.products.map((card) => card.image.priority)).toEqual([true, false, false]);
  });

  it('maps top-level categories with resolved images and skips child rows', async () => {
    mocks.listProducts.mockResolvedValue([]);
    mocks.listCategories.mockResolvedValue([
      category({ id: 1, name: 'Turquoise', slug: 'turquoise', image_key: 'media/hero.jpg' }),
      category({ id: 2, name: 'Craft', slug: 'craft', image_key: '  ' }),
      category({ id: 3, name: 'Wealth', slug: 'wealth', parent_id: 1, image_key: 'media/hero.jpg' }),
      category({ id: 4, name: 'Care', slug: 'care', image_key: 'media/care.jpg' }),
      category({ id: 5, name: 'Ritual', slug: 'ritual', image_key: 'media/ritual.jpg' }),
      category({ id: 6, name: 'Fifth', slug: 'fifth', image_key: 'media/fifth.jpg' }),
    ]);

    const model = await loadHomeModel({} as D1Database, options);

    expect(model.collections).toHaveLength(4);
    expect(model.collections.map((item) => item.text)).toEqual([
      'Care',
      'Craft',
      'Fifth',
      'Ritual',
    ]);
    expect(model.collections[0]).toEqual({
      text: 'Care',
      href: '/categories/care',
      image: expect.objectContaining({ src: '/images/media/care.jpg', alt: 'Care' }),
    });
    // A blank key is "no image", not an empty-key placeholder URL.
    expect(model.collections.find((item) => item.text === 'Craft')?.image).toBeNull();
  });

  it('exposes a brand link only for a published about page', async () => {
    mocks.listProducts.mockResolvedValue([]);
    mocks.getPublishedPageBySlug.mockResolvedValue({ title: 'About Us', slug: 'about' });
    const withPage = await loadHomeModel({} as D1Database, options);
    expect(withPage.brandLink).toEqual({ text: 'About Us', href: '/pages/about' });

    mocks.getPublishedPageBySlug.mockResolvedValue(null);
    const withoutPage = await loadHomeModel({} as D1Database, options);
    expect(withoutPage.brandLink).toBeNull();
  });

  it('resolves cloudflare gallery delivery with hero priority and responsive sizes', async () => {
    mocks.listProducts.mockResolvedValue([product(1)]);

    const model = await loadHomeModel({} as D1Database, {
      imageBaseUrl: 'https://images.example.com',
      delivery: 'cloudflare',
      currency: 'usd',
    });

    expect(model.hero?.image.src).toContain('/cdn-cgi/image/width=768,');
    expect(model.hero?.image.srcset).toContain('width=1024,');
    expect(model.hero?.image.sizes).toContain('466px');
    expect(model.products[0]?.image.src).toContain('/cdn-cgi/image/width=384,');
  });
});

describe('the store-owned homepage', () => {
  it('renders one h1 and keeps the hero CTA pointed at /products', async () => {
    const html = await renderHome(homeModel());

    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain('id="home-title"');
    expect(html).toContain('href="/products"');
    expect(html).toContain('Shop the collection');
    expect(html).toMatch(/<p class="hero-eyebrow"[^>]*>kailashorigin<\/p>/);
    expect(html).not.toContain('Namtsosoul');
    expect(html).toContain('loading="eager"');
    expect(html).toContain('fetchpriority="high"');
  });

  it('orders hero → collections → featured → brand note with one ornament band', async () => {
    const html = await renderHome(
      homeModel({
        collections: [
          {
            text: 'Turquoise',
            href: '/categories/turquoise',
            image: { src: '/images/media/cat.jpg', alt: 'Turquoise', priority: false },
          },
        ],
        products: [cardFor(product(1)), cardFor(product(2))],
      }),
    );

    const order = ['data-home', 'data-hero', 'home-collections', 'home-new-drops', 'home-brand'].map(
      (marker) => html.indexOf(marker),
    );
    for (let i = 1; i < order.length; i++) expect(order[i]).toBeGreaterThan(order[i - 1]!);
    expect(html.match(/id="ornament-band-tile"/g)).toHaveLength(1);
    expect(html.match(/<h1\b/g)).toHaveLength(1);
  });

  it.each([
    [0, 0, 0],
    [1, 1, 0],
    [2, 2, 0],
    [3, 3, 0],
    [4, 4, 0],
  ])('handles %i collections without squeezing one into a four-column row', async (count, media, text) => {
    const collections = Array.from({ length: count }, (_, i) => ({
      text: `Collection ${i + 1}`,
      href: `/categories/c${i + 1}`,
      image:
        i < media
          ? { src: `/images/media/c${i + 1}.jpg`, alt: `Collection ${i + 1}`, priority: false }
          : null,
    }));
    const html = await renderHome(homeModel({ collections }));

    if (count === 0) {
      expect(html).not.toContain('data-home-collections');
      expect(html).not.toContain('Collections');
      return;
    }
    expect(html).toContain(`data-home-collections="${count}"`);
    expect(html.match(/class="collection-card collection-card--media"/g) ?? []).toHaveLength(media);
    expect(html.match(/class="collection-text-link"/g) ?? []).toHaveLength(text);
    expect(html).toContain(`data-count="${media}"`);
  });

  it('shows compact text entries for collections without a photo', async () => {
    const html = await renderHome(
      homeModel({
        collections: [
          { text: 'Craft', href: '/categories/craft', image: null },
          {
            text: 'Turquoise',
            href: '/categories/turquoise',
            image: { src: '/images/media/cat.jpg', alt: 'Turquoise', priority: false },
          },
        ],
      }),
    );

    expect(html).toContain('class="collection-links"');
    expect(html).toContain('href="/categories/craft"');
    expect(html).toContain('href="/categories/turquoise"');
    expect(html).not.toContain('collection-card--text');
  });

  it('renders a single product as a chooser-less selector section', async () => {
    const html = await renderHome(homeModel());
    expect(html).toContain('id="home-new-drops"');
    expect(html).toContain('ps-body--single');
    expect(html).not.toContain('data-ps-chooser');
    expect(html).toContain('Home Product 1');
    expect(html).toContain('$10.01');
    expect(html).toContain('href="/products/home-product-1"');
  });

  it('drops the hero image entirely in the no-photo state and stays compact', async () => {
    const html = await renderHome(homeModel({ hero: null }));

    expect(html).toContain('home-hero--none');
    expect(html).toContain('data-hero="none"');
    expect(html).not.toContain('hero-media');
  });

  it('renders a brand link only when the model carries a published page', async () => {
    const withLink = await renderHome(
      homeModel({ brandLink: { text: 'About Us', href: '/pages/about' } }),
    );
    expect(withLink).toContain('class="brand-link"');
    expect(withLink).toContain('href="/pages/about"');
    expect(withLink).toContain('Read our story');

    const withoutLink = await renderHome(homeModel());
    expect(withoutLink).not.toContain('class="brand-link"');
    expect(withoutLink).not.toContain('/pages/');
  });

  it('escapes names and localizes interface copy', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(Home as never, {
      props: {
        model: homeModel({
          collections: [{ text: '<script>alert(1)</script>', href: '/categories/x', image: null }],
        }),
      },
    });
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('Shop the collection');
  });
});
