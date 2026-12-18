import { describe, it, expect } from 'vitest';
import { buildExportPackage, MIGRATION_EXPORT_VERSION } from './mapping';
import type { BuiltExport, MappingInput } from './mapping';
import type {
  CustomerRow,
  MetafieldRow,
  OrderSnapshot,
  ProductSnapshot,
  UrlAliasRow,
} from './db';
import type { Category } from '../categories/db';
import type { Page } from '../pages/db';
import type { ProductVariant } from '../products/variants';
import type { ProductImageRow } from '../products/db';

// ── Fixtures ────────────────────────────────────────────────────────────────
// Factories over the real snapshot types keep each case about one behaviour:
// the package builders touch every field, so a full literal would bury the
// detail under test.

const IMG_BASE = 'https://cdn.example.com';

function makeCategory(over: Partial<Category> = {}): Category {
  return {
    id: 1,
    name: 'Shirts',
    slug: 'shirts',
    parent_id: null,
    public_id: null,
    image_key: null,
    description: null,
    created_at: '2025-01-01T00:00:00Z',
    ...over,
  };
}

function makePage(over: Partial<Page> = {}): Page {
  return {
    id: 1,
    title: 'About us',
    title_zh: null,
    slug: 'about',
    body_markdown: 'We sell shirts.',
    body_markdown_zh: null,
    published: 1,
    layout: 'standard',
    public_id: 'pg_1',
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-02T00:00:00Z',
    ...over,
  };
}

function makeVariant(over: Partial<ProductVariant> = {}): ProductVariant {
  return {
    id: 1,
    public_id: null,
    product_id: 1,
    label: 'Default',
    price_cents: 1900,
    stock: 5,
    sku: 'SKU-1',
    position: 0,
    active: 1,
    image_id: null,
    weight_grams: null,
    compare_at_cents: null,
    cost_cents: null,
    barcode: null,
    ...over,
  };
}

function makeImage(over: Partial<ProductImageRow> = {}): ProductImageRow {
  return {
    id: 1,
    product_id: 1,
    image_key: 'used.png',
    position: 0,
    alt: 'Blue shirt',
    public_id: null,
    ...over,
  };
}

function makeProduct(over: Partial<ProductSnapshot> = {}): ProductSnapshot {
  return {
    id: 1,
    public_id: null,
    name: 'Blue Shirt',
    slug: 'blue-shirt',
    description: 'A shirt',
    short_description: null,
    specs_json: null,
    design_story: null,
    price_cents: 1900,
    currency: 'USD',
    image_key: 'used.png',
    stock: 5,
    active: 1,
    variant_label: null,
    weight_grams: 250,
    requires_shipping: 1,
    file_key: null,
    file_name: null,
    file_mime: null,
    file_size_bytes: null,
    related_ids: null,
    created_at: '2025-01-01T00:00:00Z',
    vendor: null,
    product_type: null,
    tags: null,
    barcode: null,
    compare_at_cents: null,
    cost_cents: null,
    seo_title: null,
    seo_description: null,
    variants: [makeVariant()],
    extras: [],
    images: [makeImage()],
    categories: [makeCategory()],
    ...over,
  };
}

function makeCustomer(over: Partial<CustomerRow> = {}): CustomerRow {
  return {
    id: 1,
    public_id: null,
    email: 'ada@example.com',
    first_name: 'Ada',
    last_name: 'Lovelace',
    phone: null,
    country_code: 'US',
    province_code: null,
    city: null,
    address1: null,
    address2: null,
    zip: null,
    company: null,
    tags: null,
    note: null,
    accepts_email_marketing: null,
    email_marketing_opted_at: null,
    accepts_sms_marketing: null,
    sms_marketing_opted_at: null,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
    ...over,
  };
}

function makeOrder(over: Partial<OrderSnapshot> = {}): OrderSnapshot {
  return {
    id: 1,
    public_id: 'ord_1',
    email: 'ada@example.com',
    amount_total_cents: 2400,
    shipping_cents: 500,
    shipping_label: 'Standard',
    shipping_weight_grams: 250,
    delivery_method: 'ship',
    discount_cents: 0,
    tax_cents: 0,
    currency: 'USD',
    status: 'paid',
    payment_method: 'stripe',
    provider_payment_id: 'pi_1',
    refunded_cents: 0,
    fulfillment_status: 'fulfilled',
    tracking_carrier: null,
    tracking_number: null,
    fulfilled_at: null,
    ship_address: JSON.stringify({ country: 'US' }),
    created_at: '2025-02-01T00:00:00Z',
    note: null,
    items: [{ name: 'Blue Shirt', price_cents: 1900, quantity: 1, sku: 'SKU-1', variant_id: 1, product_id: 1, note: null }],
    refunds: [],
    ...over,
  };
}

function makeAlias(over: Partial<UrlAliasRow> = {}): UrlAliasRow {
  return {
    id: 1,
    resource_kind: 'product',
    resource_id: 1,
    old_url: '/old-blue-shirt',
    new_url: '/blue-shirt',
    created_at: '2025-01-01T00:00:00Z',
    ...over,
  };
}

function makeMetafield(over: Partial<MetafieldRow> = {}): MetafieldRow {
  return {
    resource_kind: 'product',
    resource_id: 1,
    namespace: 'custom',
    key: 'material',
    value_json: '"cotton"',
    ...over,
  };
}

function makeInput(over: Partial<MappingInput> = {}): MappingInput {
  return {
    products: [
      makeProduct({ variants: [makeVariant({ id: 1 }), makeVariant({ id: 2, sku: 'SKU-2' })] }),
      makeProduct({
        id: 2,
        name: 'Red Shirt',
        slug: 'red-shirt',
        variants: [makeVariant({ id: 3, product_id: 2, sku: 'SKU-3' })],
        images: [],
      }),
    ],
    customers: [makeCustomer()],
    orders: [makeOrder(), makeOrder({ id: 2, public_id: 'ord_2', discount_cents: 500, amount_total_cents: 1900 })],
    aliases: [makeAlias()],
    categories: [makeCategory()],
    pages: [makePage(), makePage({ id: 2, title: 'Draft', slug: 'draft', published: 0 })],
    metafields: [makeMetafield()],
    media: [
      { image_key: 'used.png', mime_type: 'image/png', size_bytes: 1234, width: 800, height: 600 },
      { image_key: 'orphan.png', mime_type: 'image/png', size_bytes: 99, width: 10, height: 10 },
    ],
    currency: 'USD',
    imageBaseUrl: IMG_BASE,
    storeName: 'Example Store',
    ...over,
  };
}

const json = (pkg: BuiltExport, name: string) => JSON.parse(pkg.files[name]);

// ── File set + counts ───────────────────────────────────────────────────────

describe('buildExportPackage — file set', () => {
  const pkg = buildExportPackage(makeInput());

  it('emits exactly the documented package', () => {
    expect(Object.keys(pkg.files).sort()).toEqual(
      [
        'products.csv',
        'customers.csv',
        'customers-consent.json',
        'inventory.csv',
        'redirects.csv',
        'orders.jsonl',
        'collections.json',
        'reviews.json',
        'pages.json',
        'blogs.json',
        'discounts.json',
        'metafields.json',
        'media-manifest.json',
        'manifest.json',
        'README.md',
      ].sort(),
    );
  });

  it('counts the input, summing variants and image rows across products', () => {
    expect(pkg.counts).toEqual({
      products: 2,
      variants: 3,
      customers: 1,
      orders: 2,
      productImages: 1,
      categories: 1,
      pages: 2,
      redirects: 1,
      metafields: 1,
    });
  });

  it('writes one orders.jsonl line per order', () => {
    expect(pkg.files['orders.jsonl'].trimEnd().split('\n')).toHaveLength(2);
  });
});

// ── manifest.json ───────────────────────────────────────────────────────────

describe('buildExportPackage — manifest.json', () => {
  const manifest = json(buildExportPackage(makeInput()), 'manifest.json');

  it('carries the format version the code exports', () => {
    expect(manifest.format_version).toBe(MIGRATION_EXPORT_VERSION);
    // A self-describing artifact that omits itself is wrong in the one place a
    // consumer would trust it: the file list is built before manifest.json and
    // README.md are written, so they have to be appended explicitly.
    expect(manifest.files).toContain('manifest.json');
    expect(manifest.files).toContain('README.md');
    expect(new Set(manifest.files).size).toBe(manifest.files.length);
  });

  it('separates what Shopify imports directly from what the API must migrate', () => {
    expect(manifest.importable_directly).toEqual([
      'products.csv',
      'customers.csv',
      'inventory.csv',
      'redirects.csv',
    ]);
    expect(manifest.api_migration_required).toEqual(
      expect.arrayContaining(['orders.jsonl', 'collections.json', 'pages.json', 'metafields.json']),
    );
    // The two lists must not overlap, or a file would be described as both.
    for (const f of manifest.importable_directly) {
      expect(manifest.api_migration_required).not.toContain(f);
    }
  });

  it('records the source store and the counts', () => {
    expect(manifest.source).toMatchObject({ system: 'minshop', store_name: 'Example Store', currency: 'USD' });
    expect(manifest.counts.products).toBe(2);
  });
});

// ── media-manifest.json ─────────────────────────────────────────────────────

describe('buildExportPackage — media-manifest.json', () => {
  it('lists only images a product actually references, with absolute URLs', () => {
    const media = json(buildExportPackage(makeInput()), 'media-manifest.json');
    expect(media.items.map((i: { key: string }) => i.key)).toEqual(['used.png']);
    expect(media.items[0]).toMatchObject({
      url: `${IMG_BASE}/used.png`,
      mime_type: 'image/png',
      width: 800,
      height: 600,
    });
    expect(media.public_image_base).toBe(IMG_BASE);
  });

  it('falls back to root-relative URLs when no image base is configured', () => {
    const media = json(buildExportPackage(makeInput({ imageBaseUrl: '' })), 'media-manifest.json');
    expect(media.items[0].url).toBe('/images/used.png');
    expect(media.public_image_base).toBeNull();
  });
});

// ── collections.json ────────────────────────────────────────────────────────

describe('buildExportPackage — collections.json', () => {
  it('groups products under their category slug as product_handles', () => {
    const { collections } = json(buildExportPackage(makeInput()), 'collections.json');
    const shirts = collections.find((c: { handle: string }) => c.handle === 'shirts');
    expect(shirts).toMatchObject({ kind: 'category', title: 'Shirts' });
    expect(shirts.product_handles).toEqual(['blue-shirt', 'red-shirt']);
  });

  it('keeps an empty category (a collection with no members yet)', () => {
    const input = makeInput({
      categories: [makeCategory(), makeCategory({ id: 2, name: 'Hats', slug: 'hats' })],
    });
    const { collections } = json(buildExportPackage(input), 'collections.json');
    const hats = collections.find((c: { handle: string }) => c.handle === 'hats');
    expect(hats.product_handles).toEqual([]);
  });

  it('describes what the CLI does with it: one create with its products, and no nesting', () => {
    const { collections } = json(buildExportPackage(makeInput()), 'collections.json') as {
      collections: Array<{ migration: { target_api: string; note: string } }>;
    };
    // The note used to send the operator to collectionProductsConnect — a
    // mutation that does not exist in the Admin API version the CLI targets —
    // and to promise nesting the CLI has never performed.
    expect(collections[0].migration.target_api).toBe('collectionCreate + publishablePublish (Admin GraphQL)');
    expect(collections[0].migration.note).toContain('together with the products in');
    expect(collections[0].migration.note).toContain('It does not nest');
    // A collection that is only created is invisible to customers: new
    // collections are unpublished by default.
    expect(collections[0].migration.note).toContain('then publishes it to the Online Store');
    expect(collections[0].migration.note).not.toMatch(/collectionProductsConnect|collectionUpdate/);
  });
});

// ── pages.json ──────────────────────────────────────────────────────────────

describe('buildExportPackage — pages.json', () => {
  it('renders body_markdown with the storefront renderer, escaping raw HTML', () => {
    const input = makeInput({
      pages: [makePage({ body_markdown: '<script>alert(1)</script>\n\nHello **world**.' })],
    });
    const { pages } = json(buildExportPackage(input), 'pages.json');
    // The app-wide XSS invariant: page bodies cannot inject script, so the
    // migrated page must be escaped too — not a place where a body is trusted.
    expect(pages[0].body_html).not.toContain('<script>');
    expect(pages[0].body_html).toContain('&lt;script&gt;');
    expect(pages[0].body_html).toContain('<strong>world</strong>');
  });

  it('makes a page image absolute when an image base is configured', () => {
    const input = makeInput({
      pages: [makePage({ body_markdown: '![Photo](/images/hero.png)' })],
    });
    const { pages } = json(buildExportPackage(input), 'pages.json');
    expect(pages[0].body_html).toContain(`src="${IMG_BASE}/hero.png"`);
  });

  it('exports only published pages', () => {
    const { pages } = json(buildExportPackage(makeInput()), 'pages.json');
    expect(pages.map((p: { handle: string }) => p.handle)).toEqual(['about']);
  });
});

// ── metafields.json + discounts.json ────────────────────────────────────────

describe('buildExportPackage — metafields.json', () => {
  it('parses stored JSON values and keeps the target handle', () => {
    const input = makeInput({
      metafields: [
        makeMetafield({ key: 'dimensions', value_json: '{"w":10,"h":20}' }),
        makeMetafield({ key: 'material', value_json: '"cotton"' }),
      ],
    });
    const { metafields } = json(buildExportPackage(input), 'metafields.json');
    expect(metafields[0].value).toEqual({ w: 10, h: 20 });
    expect(metafields[1].value).toBe('cotton');
    expect(metafields[0].target).toEqual({ handle: 'blue-shirt' });
  });

  it('falls back to the raw string when value_json is not valid JSON', () => {
    const input = makeInput({ metafields: [makeMetafield({ value_json: 'not json {' })] });
    const { metafields } = json(buildExportPackage(input), 'metafields.json');
    expect(metafields[0].value).toBe('not json {');
  });
});

describe('buildExportPackage — product content metafields', () => {
  it('carries the authored product content into metafields.json alongside stored metafields', () => {
    const input = makeInput({
      products: [
        makeProduct({
          short_description: 'Blue-green stones.',
          specs_json: JSON.stringify([{ name: 'Item Type', value: 'Bracelet' }]),
          design_story: 'A still lake.',
        }),
        makeProduct({ id: 2, name: 'Red Shirt', slug: 'red-shirt' }),
      ],
    });
    const pkg = buildExportPackage(input);
    const { metafields } = json(pkg, 'metafields.json') as {
      metafields: Array<{ namespace: string; key: string; target: { handle: string } }>;
    };
    // 1 stored + 3 synthesized = 4.
    expect(metafields).toHaveLength(4);
    const content = metafields.filter((m) => m.namespace === 'minshop');
    expect(content.map((m) => m.key).sort()).toEqual(['design_story', 'short_description', 'specs']);
    expect(content.every((m) => m.target.handle === 'blue-shirt')).toBe(true);
    expect(pkg.counts.metafields).toBe(4);
  });

  it('a catalog with no authored content adds no minshop entries and no count change', () => {
    const pkg = buildExportPackage(makeInput());
    const { metafields } = json(pkg, 'metafields.json') as {
      metafields: Array<{ namespace: string; key: string }>;
    };
    expect(metafields.filter((m) => m.namespace === 'minshop')).toHaveLength(0);
    expect(pkg.counts.metafields).toBe(1);
  });

  it('tells the operator in the package README what still needs a human step', () => {
    const pkg = buildExportPackage(makeInput());
    expect(pkg.files['README.md']).toContain('minshop.short_description');
    expect(pkg.files['README.md']).toContain('minshop.specs');
    expect(pkg.files['README.md']).toContain('minshop.design_story');
  });
});

describe('buildExportPackage — discounts.json', () => {

  it('records only the orders that actually took a discount', () => {
    const { applied_history } = json(buildExportPackage(makeInput()), 'discounts.json');
    expect(applied_history).toEqual([
      expect.objectContaining({ order_public_id: 'ord_2', discount_cents: 500, currency: 'USD' }),
    ]);
  });
});

// ── README.md ───────────────────────────────────────────────────────────────

describe('buildExportPackage — README.md', () => {
  const readme = buildExportPackage(makeInput()).files['README.md'];

  it('names the official import files and the documented import order', () => {
    expect(readme).toContain('products.csv');
    expect(readme).toContain('Import order');
  });

  it('carries the count block at export time', () => {
    expect(readme).toContain('- products: 2');
    expect(readme).toContain('- variants: 3');
  });

  it('tells the merchant to keep the image base publicly reachable', () => {
    expect(readme).toContain(IMG_BASE);
    const relative = buildExportPackage(makeInput({ imageBaseUrl: '' })).files['README.md'];
    expect(relative).toContain('IMAGE_BASE_URL');
  });

  // The package leaves the repo with the operator, so its README is the one
  // document that cannot be corrected later. It used to promise a paid,
  // fulfilled order import and an `--since` re-export, neither of which the
  // CLI performs.
  it('says the CLI does not migrate historical orders, instead of promising an import', () => {
    expect(readme).toContain('Historical orders are NOT migrated by the CLI');
    expect(readme).toContain('| orders.jsonl | intermediate | NOT migrated by the CLI yet');
    expect(readme).not.toMatch(/ALREADY PAID \+ FULFILLED|Order API/);
  });

  it('lists, at step 5, only the phases the CLI runs — and the check it has not had', () => {
    // Compared without line breaks: the sentence wraps inside the README.
    const flat = readme.replace(/\s+/g, ' ');
    expect(flat).toContain('collections, customer marketing consent,');
    expect(flat).not.toContain('Everything else via the CLI');
    expect(flat).not.toMatch(/\(orders, collections/);
    expect(flat).toContain('have NOT been verified against a real store yet');
  });

  it('says that collections are published, and what the exit status means', () => {
    const flat = readme.replace(/\s+/g, ' ');

    // Both were missing while the CLI created collections customers could not
    // see, and exited 0 with failed fields.
    expect(flat).toContain('Collections are published to the Online Store');
    expect(flat).toContain('the exit status is 0 only when nothing failed and nothing is pending');
    expect(readme).toContain('| collections.json | intermediate | tools/shopify-migrate CLI (collectionCreate with its products, then published to the Online Store) |');
  });

  it('lists historical orders and collection nesting under what is not migrated', () => {
    const notMigrated = readme.slice(
      readme.indexOf('## What is NOT migrated'),
      readme.indexOf('## Counts at export time'),
    );
    expect(notMigrated).toContain('Historical orders');
    expect(notMigrated).toContain('nesting of collections');
  });
});
