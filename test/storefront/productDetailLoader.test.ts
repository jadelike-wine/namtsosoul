import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';

/**
 * Exercises loadProductDetail itself, not the helper it calls.
 *
 * The earlier version of this file asserted on requirePublicId directly, which
 * would have kept passing if the loader reverted to `public_id ?? ''` — the very
 * defect it was written to prevent. A row reaching a public surface without its
 * public ID is a deploy-order bug, and the page must fail rather than render 200
 * with an empty product_id whose Add to cart breaks later.
 */

const rows = {
  product: {
    id: 42,
    public_id: 'prod_k7m2qx8vn6' as string | null,
    name: 'Sample Tee',
    slug: 'sample-tee',
    description: 'A shirt.',
    short_description: null as string | null,
    tags: null as string | null,
    specs_json: null as string | null,
    design_story: null as string | null,
    price_cents: 2400,
    currency: 'usd',
    image_key: 'media/tee.jpg',
    stock: 7,
    active: 1,
    variant_label: 'Size',
    weight_grams: null,
    requires_shipping: 1,
    related_ids: null,
    created_at: '2026-01-01T00:00:00Z',
  } as Record<string, unknown>,
  variants: [] as Array<Record<string, unknown>>,
  extras: [] as Array<Record<string, unknown>>,
  images: [] as Array<Record<string, unknown>>,
  addons: [] as Array<Record<string, unknown>>,
  related: [] as Array<Record<string, unknown>>,
};

vi.mock('../../src/features/products/db', () => ({
  getProductBySlug: vi.fn(async () => rows.product),
  getProductsBySlugs: vi.fn(async () => rows.addons),
  listProductImages: vi.fn(async () => rows.images),
  listCardImageAlts: vi.fn(async () => new Map()),
}));
vi.mock('../../src/features/products/variants', () => ({
  listProductOptions: vi.fn(async () => ({ variants: rows.variants, styles: [] })),
  listExtras: vi.fn(async () => rows.extras),
}));
vi.mock('../../src/features/categories/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/features/categories/db')>();
  return {
    ...actual,
    categoriesForProduct: vi.fn(async () => []),
    categoriesForProducts: vi.fn(async () => new Map()),
    relatedProducts: vi.fn(async () => rows.related),
    listCategories: vi.fn(async () => []),
  };
});
vi.mock('../../src/features/products/styles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/features/products/styles')>();
  return {
    ...actual,
    styleImages: vi.fn(async () => []),
    variantSummaries: vi.fn(async () => new Map()),
  };
});
vi.mock('../../src/features/search', () => ({
  getRelatedStored: vi.fn(async () => []),
  storeRelatedIds: vi.fn(async () => undefined),
}));
vi.mock('../../src/features/payments', () => ({
  enabledMethods: vi.fn(() => []),
}));
const storyFaq = vi.hoisted(() => ({
  blocks: vi.fn(async () => [{ id: 1, name: 'Story' }]),
  productFaqs: vi.fn(async () => [{ id: 2, question: 'Q?' }]),
}));
vi.mock('../../src/features/product-story/db', () => ({ blocks: storyFaq.blocks }));
vi.mock('../../src/features/product-faq/db', () => ({ productFaqs: storyFaq.productFaqs }));

const { loadProductDetail } = await import('../../src/features/storefront/productDetail');
const { listCategories } = await import('../../src/features/categories/db');

type DetailSettings = Parameters<typeof loadProductDetail>[1]['settings'];

const load = (
  settings?: DetailSettings,
  options: Partial<Parameters<typeof loadProductDetail>[1]> = {},
) =>
  loadProductDetail({} as D1Database, {
    slug: 'sample-tee',
    searchParams: new URLSearchParams(),
    settings,
    imageBaseUrl: '',
    delivery: undefined,
    currency: 'usd',
    origin: 'https://shop.example.com',
    pathname: '/products/sample-tee',
    ...options,
  });

const variant = (overrides: Record<string, unknown> = {}) => ({
  id: 7,
  public_id: 'var_aaaaaaaaaa',
  label: 'Small',
  price_cents: 2400,
  stock: 5,
  sku: null,
  position: 0,
  active: 1,
  image_id: null,
  ...overrides,
});
const extra = (overrides: Record<string, unknown> = {}) => ({
  id: 9,
  public_id: 'xtra_cccccccccc',
  label: 'Gift wrap',
  price_delta_cents: 500,
  position: 0,
  active: 1,
  ...overrides,
});

const galleryRow = (overrides: Record<string, unknown> = {}) => ({
  id: 11,
  public_id: 'pimg_dddddddddd',
  image_key: 'media/tee-front.jpg',
  position: 0,
  alt: null,
  ...overrides,
});

beforeEach(() => {
  rows.product = { ...rows.product, public_id: 'prod_k7m2qx8vn6' };
  rows.variants = [];
  rows.extras = [];
  rows.images = [];
  rows.addons = [];
  rows.related = [];
});

describe('loadProductDetail content fields (phase 3)', () => {
  it('an old product keeps the description excerpt and renders nothing for the new blocks', async () => {
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('expected ok');
    expect(loaded.model.summary).toBe('A shirt.');
    expect(loaded.model.materialTags).toEqual([]);
    expect(loaded.model.specs).toEqual([]);
    expect(loaded.model.designStoryHtml).toBeNull();
    // The long description still reaches the page exactly as before.
    expect(loaded.model.descriptionHtml).toContain('A shirt.');
  });

  it('an authored short description wins over the excerpt', async () => {
    rows.product = { ...rows.product, short_description: 'Hand-knotted lake-stone bracelet.' };
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('expected ok');
    expect(loaded.model.summary).toBe('Hand-knotted lake-stone bracelet.');
    // The description itself is untouched — it still renders in its own block.
    expect(loaded.model.descriptionHtml).toContain('A shirt.');
  });

  it('parses tags and specs from their stored shapes', async () => {
    rows.product = {
      ...rows.product,
      tags: 'Turquoise, Cotton Cord',
      specs_json: JSON.stringify([
        { name: 'Item Type', value: 'Bracelet' },
        { name: 'Craft', value: 'Handwoven' },
      ]),
    };
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('expected ok');
    expect(loaded.model.materialTags).toEqual(['Turquoise', 'Cotton Cord']);
    expect(loaded.model.specs).toEqual([
      { name: 'Item Type', value: 'Bracelet' },
      { name: 'Craft', value: 'Handwoven' },
    ]);
  });

  it('degrades malformed specs to none instead of failing the page', async () => {
    rows.product = { ...rows.product, specs_json: '{oops' };
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('expected ok');
    expect(loaded.model.specs).toEqual([]);
  });

  it('renders the design story through the sanitized markdown renderer', async () => {
    rows.product = {
      ...rows.product,
      design_story: 'Inspired by a **still lake**.\n\n<script>alert(1)</script>',
    };
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('expected ok');
    // Bold parses; raw HTML is ESCAPED (html:false), so it can never execute.
    expect(loaded.model.designStoryHtml).toContain('<strong>still lake</strong>');
    expect(loaded.model.designStoryHtml).toContain('&lt;script&gt;');
    expect(loaded.model.designStoryHtml).not.toContain('<script>');
  });
});

describe('loadProductDetail public-ID policy', () => {
  it('builds a page when every row has its public ID', async () => {
    rows.variants = [variant()];
    rows.extras = [extra()];
    rows.images = [galleryRow(), galleryRow({ id: 12, public_id: 'pimg_eeeeeeeeee' })];

    const loaded = await load();

    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    expect(loaded.model.id).toBe('prod_k7m2qx8vn6');
    expect(loaded.purchase.productId).toBe('prod_k7m2qx8vn6');
    expect(loaded.purchase.variants[0].id).toBe('var_aaaaaaaaaa');
    expect(loaded.purchase.extras[0].id).toBe('xtra_cccccccccc');
    expect(loaded.model.images[0].anchor).toBe('pimg_dddddddddd');
  });

  it('refuses a product without a public ID', async () => {
    rows.product = { ...rows.product, public_id: null };

    await expect(load()).rejects.toThrow(/product row 42 has no public_id/);
  });

  it('refuses a variant without a public ID', async () => {
    rows.variants = [variant({ public_id: null })];

    await expect(load()).rejects.toThrow(/variant row 7 has no public_id/);
  });

  it('refuses an extra without a public ID', async () => {
    rows.extras = [extra({ public_id: null })];

    await expect(load()).rejects.toThrow(/extra row 9 has no public_id/);
  });

  it('refuses a gallery image without a public ID', async () => {
    // The old fallback published the R2 object key as a DOM anchor instead.
    rows.images = [galleryRow({ public_id: null })];

    await expect(load()).rejects.toThrow(/product image row 11 has no public_id/);
  });

  it('refuses the image a variant points at when that image has no public ID', async () => {
    rows.images = [galleryRow({ public_id: null })];
    rows.variants = [variant({ image_id: 11 })];

    await expect(load()).rejects.toThrow(/product image row 11 has no public_id/);
  });

  it('reports not_found rather than throwing for a missing slug', async () => {
    const db = await import('../../src/features/products/db');
    vi.mocked(db.getProductBySlug).mockResolvedValueOnce(null);

    await expect(load()).resolves.toEqual({ status: 'not_found' });
  });
});

describe('loadProductDetail image renditions', () => {
  it('caps the viewer rendition at 1536w while the inline frame stays on the delivery ladder', async () => {
    rows.images = [galleryRow()];
    const loaded = await load(undefined, {
      imageBaseUrl: 'https://images.example.com',
      delivery: 'cloudflare',
    });
    if (loaded.status !== 'ok') throw new Error('expected ok');

    const frame = loaded.model.images[0];
    expect(frame.hero.src).toContain('/cdn-cgi/image/width=768,');
    expect(frame.hero.srcset).toContain('width=1024,');
    // Zoom needs more than the 1024w ladder top at 2x, but not the multi-MB
    // stored original: the zoom usage caps it at 1536w.
    expect(frame.full.src).toContain('/cdn-cgi/image/width=1536,');
    expect(frame.full.src).toContain('https://images.example.com/media/tee-front.jpg');
    expect(frame.full.srcset).toContain('1536w');
    expect(frame.full.alt).toBe('Sample Tee');

    expect(loaded.model.heroImage.src).toContain('/cdn-cgi/image/width=768,');
    expect(loaded.model.heroFullImage?.src).toContain('/cdn-cgi/image/width=1536,');
    expect(loaded.model.heroFullImage?.src).toContain('https://images.example.com/media/tee.jpg');
  });

  it('scoped delivery transforms the gallery and related rail on the product page', async () => {
    rows.images = [galleryRow()];
    rows.related = [
      { ...rows.product, id: 43, public_id: 'prod_related1', slug: 'related-tee', image_key: 'media/related.jpg' },
    ];
    const loaded = await load(undefined, {
      imageBaseUrl: 'https://images.example.com',
      delivery: 'cloudflare-home',
    });
    if (loaded.status !== 'ok') throw new Error('expected ok');

    const frame = loaded.model.images[0];
    expect(frame.hero.src).toContain('/cdn-cgi/image/width=768,');
    expect(frame.hero.priority).toBe(true);
    expect(frame.thumbnail.src).toContain('/cdn-cgi/image/width=128,');
    expect(frame.thumbnail.alt).toBe('');
    expect(frame.full.src).toContain('/cdn-cgi/image/width=1536,');
    for (const card of loaded.model.related) {
      expect(card.image.src).toContain('/cdn-cgi/image/width=384,');
      expect(card.image.srcset).toBeDefined();
    }
  });

  it('omits the viewer rendition when the product has no stored photo', async () => {
    rows.product = { ...rows.product, image_key: null };
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('expected ok');

    expect(loaded.model.heroImage.src).toBe('/placeholder.png');
    expect(loaded.model.heroFullImage).toBeUndefined();
  });
});

describe('loadProductDetail intent categories', () => {
  type CategoryRow = {
    id: number;
    name: string;
    slug: string;
    parent_id: number | null;
    public_id: string | null;
    image_key: string | null;
    description: string | null;
    created_at: string;
  };
  const category = (
    over: Partial<CategoryRow> & { id: number; name: string; slug: string },
  ): CategoryRow => ({
    parent_id: null,
    public_id: null,
    image_key: null,
    description: null,
    created_at: '2026-01-01',
    ...over,
  });
  const tree: CategoryRow[] = [
    category({ id: 1, name: 'Blessings by Intention', slug: 'blessings-by-intention' }),
    category({ id: 2, name: 'Wealth', slug: 'wealth', parent_id: 1 }),
    category({ id: 3, name: 'Protection', slug: 'protection', parent_id: 1 }),
    category({ id: 4, name: 'Himalaya Turquoise', slug: 'himalaya-turquoise' }),
    category({ id: 5, name: 'Turquoise Bracelets', slug: 'turquoise-bracelets', parent_id: 4 }),
  ];

  const loadWithCategories = async (
    assignedIds: number[],
    options: Partial<Parameters<typeof loadProductDetail>[1]> = {},
  ) => {
    const db = await import('../../src/features/categories/db');
    vi.mocked(db.categoriesForProduct).mockResolvedValueOnce(
      assignedIds.map((id) => tree.find((c) => c.id === id)!),
    );
    vi.mocked(db.listCategories).mockResolvedValueOnce(tree);
    return load(undefined, options);
  };

  it('splits categories under the configured intent root into the intent group', async () => {
    const loaded = await loadWithCategories([2, 5], {
      intentRoot: 'Blessings by Intention',
    });
    if (loaded.status !== 'ok') throw new Error('expected ok');

    expect(loaded.model.intentCategories).toEqual([
      { text: 'Wealth', href: '/categories/wealth' },
    ]);
    // The breadcrumb/category list still carries every assigned category.
    expect(loaded.model.categories.map((c) => c.text)).toEqual(['Wealth', 'Turquoise Bracelets']);
  });

  it('accepts the intent root slug', async () => {
    const loaded = await loadWithCategories([3, 5], {
      intentRoot: 'blessings-by-intention',
    });
    if (loaded.status !== 'ok') throw new Error('expected ok');

    expect(loaded.model.intentCategories).toEqual([
      { text: 'Protection', href: '/categories/protection' },
    ]);
  });

  it('renders no intent group when no intent root is configured', async () => {
    const loaded = await loadWithCategories([2, 5]);
    if (loaded.status !== 'ok') throw new Error('expected ok');

    expect(loaded.model.intentCategories).toEqual([]);
  });

  it('leaves out categories from other roots', async () => {
    const loaded = await loadWithCategories([5], { intentRoot: 'Blessings by Intention' });
    if (loaded.status !== 'ok') throw new Error('expected ok');

    expect(loaded.model.intentCategories).toEqual([]);
  });
});

describe('loadProductDetail blessing add-on bar', () => {
  const service = (overrides: Record<string, unknown> = {}) => ({
    id: 51,
    public_id: 'prod_aaaaaaaaaa',
    name: 'Himalayan Dedication Ritual for Your Jewelry',
    name_zh: null,
    slug: 'himalayan-dedication-ritual-for-your-jewelry',
    description: null,
    short_description: 'One blessing covers every item. More detail follows.',
    price_cents: 3800,
    image_key: 'media/ritual.jpg',
    stock: 10,
    active: 1,
    ...overrides,
  });

  it('resolves short card copy per slug and price from the rows', async () => {
    rows.addons = [
      service({
        id: 52,
        public_id: 'prod_bbbbbbbbbb',
        name: 'Butter Lamps Offered at Jokhang Temple',
        slug: 'butter-lamps-offered-at-jokhang-temple',
        short_description: 'One hundred lamps lit in Lhasa.',
        price_cents: 6000,
      }),
      service({
        id: 53,
        public_id: 'prod_cccccccccc',
        name: 'Sacred Winds of Tibet – Prayer Flag Offering',
        slug: 'sacred-winds-of-tibet-prayer-flag-offering',
        short_description: null,
        price_cents: 18900,
      }),
      service(),
    ];
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('expected ok');
    // Prices stay the DB rows' (38/60/189); display copy is the short
    // captain-approved card copy, not the long DB names.
    expect(
      loaded.model.addonServices?.map((s) => [s.slug, s.name, s.subtitle, s.formattedPrice]),
    ).toEqual([
      ['himalayan-dedication-ritual-for-your-jewelry', 'Jewelry Blessing Ritual', 'For your jewelry', '$38.00'],
      ['butter-lamps-offered-at-jokhang-temple', 'Butter Lamp Offering', 'Ritual in Tibet', '$60.00'],
      ['sacred-winds-of-tibet-prayer-flag-offering', 'Prayer Flag Offering', 'Ritual in Tibet', '$189.00'],
    ]);
    // No compare-at data on the rows: no strikethrough price is fabricated.
    expect(
      loaded.model.addonServices?.every((s) => s.formattedCompareAtPrice === undefined),
    ).toBe(true);
    expect(loaded.cacheTagIds).toContain('prod_aaaaaaaaaa');
  });

  it('carries a compare-at price only when it exceeds the row price', async () => {
    rows.addons = [
      service({ compare_at_cents: 4800 }),
      service({
        id: 52,
        public_id: 'prod_bbbbbbbbbb',
        slug: 'butter-lamps-offered-at-jokhang-temple',
        price_cents: 6000,
        compare_at_cents: 6000,
      }),
    ];
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('expected ok');
    expect(loaded.model.addonServices?.[0]?.formattedCompareAtPrice).toBe('$48.00');
    expect(loaded.model.addonServices?.[1]?.formattedCompareAtPrice).toBeUndefined();
  });

  it('gives Chinese card copy for zh-CN', async () => {
    rows.addons = [service()];
    const loaded = await load(undefined, { locale: 'zh-CN' });
    if (loaded.status !== 'ok') throw new Error('expected ok');
    expect(loaded.model.addonServices?.[0]).toMatchObject({
      name: '饰品祝福仪式',
      subtitle: '为你的饰品祈福',
    });
  });

  it('flags service products so jewelry information tabs hide', async () => {
    rows.product = {
      ...rows.product,
      slug: 'butter-lamps-offered-at-jokhang-temple',
      requires_shipping: 1,
    };
    const service = await load();
    if (service.status !== 'ok') throw new Error('expected ok');
    expect(service.model.serviceProduct).toBe(true);

    rows.product = { ...rows.product, slug: 'sample-tee', requires_shipping: 1 };
    const physical = await load();
    if (physical.status !== 'ok') throw new Error('expected ok');
    expect(physical.model.serviceProduct).toBe(false);
  });

  it('never offers a service on its own page', async () => {
    rows.product = {
      ...rows.product,
      slug: 'himalayan-dedication-ritual-for-your-jewelry',
    };
    rows.addons = [service()];
    const loaded = await load();
    if (loaded.status !== 'ok') throw new Error('expected ok');
    expect(loaded.model.addonServices).toEqual([]);
  });
});


describe('loadProductDetail TTFB phase 2', () => {
  it('reuses a supplied category tree instead of reading it again', async () => {
    vi.mocked(listCategories).mockClear();
    const loaded = await load(undefined, { categoryTree: [] });
    expect(loaded.status).toBe('ok');
    expect(listCategories).not.toHaveBeenCalled();
  });

  it('reads story blocks and FAQs in the loader graph by product id', async () => {
    storyFaq.blocks.mockClear();
    storyFaq.productFaqs.mockClear();
    const loaded = await load({ productStoryBlocksEnabled: true } as DetailSettings);
    if (loaded.status !== 'ok') throw new Error('expected ok');
    expect(storyFaq.blocks).toHaveBeenCalledWith(expect.anything(), 42);
    expect(storyFaq.productFaqs).toHaveBeenCalledWith(expect.anything(), 42);
    expect(loaded.storyBlocks).toHaveLength(1);
    expect(loaded.faqs).toHaveLength(1);
  });

  it('skips the story read when story blocks are disabled', async () => {
    storyFaq.blocks.mockClear();
    const loaded = await load({ productStoryBlocksEnabled: false } as DetailSettings);
    if (loaded.status !== 'ok') throw new Error('expected ok');
    expect(storyFaq.blocks).not.toHaveBeenCalled();
    expect(loaded.storyBlocks).toEqual([]);
  });
});
