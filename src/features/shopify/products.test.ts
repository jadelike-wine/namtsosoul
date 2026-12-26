import { describe, it, expect } from 'vitest';
import {
  productToCsvRows,
  encodeProductsCsv,
  countTags,
  productContentMetafields,
  type ProductExportContext,
} from './products';
import { parseCsv } from './csv';
import { PRODUCT_CSV_HEADERS } from './types';
import type { ProductSnapshot } from './db';
import type { ProductVariant } from '../products/variants';
import type { ProductImageRow } from '../products/db';
import { inventoryRows } from './redirects';

function makeVariant(overrides: Partial<ProductVariant> = {}): ProductVariant {
  return {
    id: 1,
    public_id: 'var_1',
    product_id: 1,
    label: 'Red',
    price_cents: 1999,
    stock: 5,
    sku: 'SKU-RED',
    position: 0,
    active: 1,
    image_id: null,
    weight_grams: null,
    compare_at_cents: null,
    cost_cents: null,
    barcode: null,
    ...overrides,
  };
}

function makeImage(overrides: Partial<ProductImageRow> = {}): ProductImageRow {
  return {
    id: 1,
    product_id: 1,
    image_key: 'products/1/hero.jpg',
    position: 0,
    alt: null,
    public_id: 'img_1',
    ...overrides,
  };
}

function makeProduct(overrides: Partial<ProductSnapshot> = {}): ProductSnapshot {
  return {
    id: 1,
    public_id: 'prd_1',
    name: 'Test Tee',
    slug: 'test-tee',
    description: null,
    short_description: null,
    specs_json: null,
    design_story: null,
    price_cents: 1999,
    currency: 'usd',
    image_key: null,
    stock: 7,
    active: 1,
    variant_label: null,
    weight_grams: null,
    requires_shipping: 1,
    file_key: null,
    file_name: null,
    file_mime: null,
    file_size_bytes: null,
    related_ids: null,
    created_at: '2026-01-01 00:00:00',
    vendor: null,
    product_type: null,
    tags: null,
    barcode: null,
    compare_at_cents: null,
    cost_cents: null,
    seo_title: null,
    seo_description: null,
    variants: [],
    extras: [],
    images: [],
    categories: [],
    ...overrides,
  };
}

const ctx: ProductExportContext = {
  imageBaseUrl: 'https://shop.test',
  storeName: 'Test Store',
};

/** Read one cell by header name so a column reorder cannot silently pass. */
function cell(row: string[], header: string): string {
  const i = (PRODUCT_CSV_HEADERS as readonly string[]).indexOf(header);
  expect(i).toBeGreaterThanOrEqual(0);
  return row[i] ?? '';
}

describe('productToCsvRows — template shape', () => {
  it('exports both Style and Size and preserves the shared stock separately', () => {
    const p = makeProduct({
      variants: [
        makeVariant({ id: 11, is_style: 1, label: 'Ink Scroll', price_cents: 2400, stock: 10, short_description: 'Ink notes.' }),
        makeVariant({ id: 12, is_style: 1, label: 'Mountain Snow', price_cents: 3500, stock: 10 }),
        makeVariant({ id: 21, label: 'XS' }),
        makeVariant({ id: 22, label: 'Customize', size_kind: 2 }),
      ],
      styleImages: [{ style_id: 11, id: 41, public_id: 'pimg_1', image_key: 'ink.jpg' }],
    });
    const rows = productToCsvRows(p, ctx);
    expect(rows.map((row) => [
      cell(row, 'Option1 name'), cell(row, 'Option1 value'), cell(row, 'Option2 name'),
      cell(row, 'Option2 value'), cell(row, 'Price'), cell(row, 'Inventory quantity'),
    ])).toEqual([
      ['Style', 'Ink Scroll', 'Size', 'XS', '24.00', '0'],
      ['Style', 'Ink Scroll', 'Size', 'Customize', '24.00', '0'],
      ['Style', 'Mountain Snow', 'Size', 'XS', '35.00', '0'],
      ['Style', 'Mountain Snow', 'Size', 'Customize', '35.00', '0'],
    ]);
    expect(cell(rows[0]!, 'Status')).toBe('draft');
    expect(cell(rows[0]!, 'Variant image URL')).toBe('https://shop.test/ink.jpg');
    expect(inventoryRows([p], 'Shopify').map((row) => [row[0], row[4]])).toEqual([
      ['style-11-size-21', '0'], ['style-11-size-22', '0'],
      ['style-12-size-21', '0'], ['style-12-size-22', '0'],
    ]);
    const metadata = JSON.parse(productContentMetafields(p).find((field) => field.key === 'style_options')!.value_json);
    expect(metadata.styles.map((style: { stock: number }) => style.stock)).toEqual([10, 10]);
    expect(metadata.styles[0]).toMatchObject({ short_description: 'Ink notes.', images: ['ink.jpg'] });
    expect(metadata.sizes[1]).toMatchObject({ label: 'Customize', size_kind: 2 });
  });
  it('fills every row to the template width, image rows included', () => {
    const p = makeProduct({
      variants: [makeVariant({ id: 1 }), makeVariant({ id: 2 }), makeVariant({ id: 3 })],
      images: [
        makeImage({ id: 1, position: 0 }),
        makeImage({ id: 2, position: 1 }),
        makeImage({ id: 3, position: 2 }),
      ],
    });

    const rows = productToCsvRows(p, ctx);
    // A short row shifts every following column, so Shopify would read a
    // description as a SKU — width is the hard contract of the 61-col template.
    for (const row of rows) expect(row).toHaveLength(61);
    expect(PRODUCT_CSV_HEADERS).toHaveLength(61);
  });

  it('puts product-level cells on the first row only and repeats the URL handle', () => {
    const p = makeProduct({
      name: 'Test Tee',
      slug: 'test-tee',
      description: 'Cotton.',
      tags: 'sale',
      active: 0,
      seo_title: 'Test Tee',
      variants: [makeVariant({ id: 1, label: 'Red' }), makeVariant({ id: 2, label: 'Blue' })],
    });

    const [first, second] = productToCsvRows(p, ctx);

    expect(cell(first!, 'Title')).toBe('Test Tee');
    expect(cell(first!, 'Description')).toBe('<p>Cotton.</p>');
    expect(cell(first!, 'Tags')).toBe('sale');
    expect(cell(first!, 'Status')).toBe('draft');
    expect(cell(first!, 'Published on online store')).toBe('FALSE');
    expect(cell(first!, 'SEO title')).toBe('Test Tee');

    // Product-level fields repeat would duplicate the product on import.
    expect(cell(second!, 'Title')).toBe('');
    expect(cell(second!, 'Description')).toBe('');
    expect(cell(second!, 'Tags')).toBe('');

    // The handle is the join key between rows: it must be on every row.
    expect(cell(first!, 'URL handle')).toBe('test-tee');
    expect(cell(second!, 'URL handle')).toBe('test-tee');
  });

  it('emits one row per variant plus one row per extra image', () => {
    const p = makeProduct({
      variants: [makeVariant({ id: 1, sku: 'A' }), makeVariant({ id: 2, sku: 'B' }), makeVariant({ id: 3, sku: 'C' })],
      images: [
        makeImage({ id: 1, image_key: 'products/1/a.jpg', position: 0 }),
        makeImage({ id: 2, image_key: 'products/1/b.jpg', position: 1 }),
        makeImage({ id: 3, image_key: 'products/1/c.jpg', position: 2 }),
      ],
    });

    const rows = productToCsvRows(p, ctx);
    // 3 variant rows + (3 - 1) additional-image rows.
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => cell(r, 'SKU'))).toEqual(['A', 'B', 'C', '', '']);

    // The first image rides the first row; the rest get handle-only rows.
    expect(cell(rows[0]!, 'Product image URL')).toBe('https://shop.test/products/1/a.jpg');
    expect(cell(rows[0]!, 'Image position')).toBe('1');
    expect(cell(rows[3]!, 'Title')).toBe('');
    expect(cell(rows[3]!, 'Product image URL')).toBe('https://shop.test/products/1/b.jpg');
    expect(cell(rows[4]!, 'Product image URL')).toBe('https://shop.test/products/1/c.jpg');
  });

  it('falls back to a single "Default Title" row when the product has no variants', () => {
    const p = makeProduct({ stock: 12, images: [] });

    const rows = productToCsvRows(p, ctx);
    expect(rows).toHaveLength(1);
    // Shopify's CSV import expects `Default Title` for a variant-less product.
    expect(cell(rows[0]!, 'Option1 name')).toBe('Default Title');
    expect(cell(rows[0]!, 'Option1 value')).toBe('');
    // The synthetic SKU is what inventory.csv keys its row on, so a variant-less
    // product's stock is actually matched on import instead of being dropped.
    expect(cell(rows[0]!, 'SKU')).toBe(`prod-${p.id}`);
    expect(cell(rows[0]!, 'Inventory quantity')).toBe('12');
    expect(cell(rows[0]!, 'Price')).toBe('19.99');
  });

  it('uses the variant group label for Option1 and the variant label as its value', () => {
    const p = makeProduct({
      variant_label: 'Size',
      variants: [makeVariant({ label: 'Large' })],
    });

    const [row] = productToCsvRows(p, ctx);
    expect(cell(row!, 'Option1 name')).toBe('Size');
    expect(cell(row!, 'Option1 value')).toBe('Large');
  });

  it('emits no image row when the product has no gallery images', () => {
    const rows = productToCsvRows(makeProduct({ variants: [makeVariant()] }), ctx);
    expect(rows).toHaveLength(1);
    expect(cell(rows[0]!, 'Product image URL')).toBe('');
  });
});

describe('productToCsvRows — money', () => {
  it('writes prices in major units with no currency symbol', () => {
    const [row] = productToCsvRows(makeProduct({ price_cents: 1999, currency: 'usd' }), ctx);
    // Shopify parses `19.99`; `1999` would import as $1999 and `$19.99` not at all.
    expect(cell(row!, 'Price')).toBe('19.99');
    expect(cell(row!, 'Price')).not.toContain('$');
  });

  it('follows the currency decimal count (JPY has none)', () => {
    const [row] = productToCsvRows(makeProduct({ price_cents: 1000, currency: 'jpy' }), ctx);
    // A hardcoded /100 would export 10 JPY for a ¥1000 product.
    expect(cell(row!, 'Price')).toBe('1000');
  });

  it('prefers the variant compare-at / cost and falls back to the product-level value', () => {
    const p = makeProduct({
      compare_at_cents: 2200,
      cost_cents: 800,
      variants: [
        makeVariant({ id: 1, compare_at_cents: 2500, cost_cents: 900 }),
        makeVariant({ id: 2, compare_at_cents: null, cost_cents: null }),
      ],
    });

    const [withOwn, inheriting] = productToCsvRows(p, ctx);
    expect(cell(withOwn!, 'Compare-at price')).toBe('25.00');
    expect(cell(withOwn!, 'Cost per item')).toBe('9.00');
    // NULL on the variant means "inherit", never "zero".
    expect(cell(inheriting!, 'Compare-at price')).toBe('22.00');
    expect(cell(inheriting!, 'Cost per item')).toBe('8.00');
  });

  it('leaves compare-at and cost blank when neither level sets them', () => {
    const [row] = productToCsvRows(makeProduct({ variants: [makeVariant()] }), ctx);
    expect(cell(row!, 'Compare-at price')).toBe('');
    expect(cell(row!, 'Cost per item')).toBe('');
  });
});

describe('productToCsvRows — vendor', () => {
  it('falls back to the store name when the product has no vendor', () => {
    expect(cell(productToCsvRows(makeProduct({ vendor: null }), ctx)[0]!, 'Vendor')).toBe('Test Store');
  });

  it('treats a whitespace-only vendor as missing', () => {
    expect(cell(productToCsvRows(makeProduct({ vendor: '   ' }), ctx)[0]!, 'Vendor')).toBe(
      'Test Store',
    );
  });

  it('keeps a real vendor value', () => {
    expect(cell(productToCsvRows(makeProduct({ vendor: 'Acme' }), ctx)[0]!, 'Vendor')).toBe('Acme');
  });
});

describe('productToCsvRows — description HTML', () => {
  const description = (d: string | null) =>
    cell(productToCsvRows(makeProduct({ description: d }), ctx)[0]!, 'Description');

  it('wraps plain text in a paragraph', () => {
    expect(description('Soft cotton tee.')).toBe('<p>Soft cotton tee.</p>');
  });

  it('splits paragraphs on a blank line', () => {
    expect(description('First.\n\nSecond.')).toBe('<p>First.</p>\n<p>Second.</p>');
  });

  it('turns a single newline into a line break, not a new paragraph', () => {
    expect(description('Line one\nLine two')).toBe('<p>Line one<br>Line two</p>');
  });

  it('escapes raw HTML so no script can reach the CSV', () => {
    const html = description('<script>alert(1)</script>');
    // The description column is imported as HTML, so an unescaped tag would
    // execute on the target storefront.
    expect(html).not.toContain('<script>');
    expect(html).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
  });

  it('escapes a bare "<" and a pre-existing entity ampersand', () => {
    expect(description('a < b')).toBe('<p>a &lt; b</p>');
    // Ampersand first, or `&lt;` in the source would double-decode.
    expect(description('already &lt; escaped')).toBe('<p>already &amp;lt; escaped</p>');
  });

  it('returns an empty cell for a null description', () => {
    expect(description(null)).toBe('');
  });
});

describe('productToCsvRows — image URLs', () => {
  const imageUrl = (base: string) =>
    cell(
      productToCsvRows(makeProduct({ images: [makeImage({ image_key: 'products/1/a.jpg' })] }), {
        ...ctx,
        imageBaseUrl: base,
      })[0]!,
      'Product image URL',
    );

  it('makes image URLs absolute when an image base is set', () => {
    // Shopify fetches product images over HTTP; a relative path would 404.
    expect(imageUrl('https://shop.test')).toBe('https://shop.test/products/1/a.jpg');
  });

  it('does not double the slash when the base has a trailing one', () => {
    expect(imageUrl('https://shop.test/')).toBe('https://shop.test/products/1/a.jpg');
  });

  it('falls back to the root-relative /images route when the base is empty', () => {
    expect(imageUrl('')).toBe('/images/products/1/a.jpg');
  });
});

describe('encodeProductsCsv', () => {
  it('emits a BOM, the 61-column header, and one line per row', () => {
    const p = makeProduct({
      variants: [makeVariant({ id: 1 }), makeVariant({ id: 2 })],
      images: [makeImage({ id: 1, position: 0 }), makeImage({ id: 2, position: 1 })],
    });

    const text = encodeProductsCsv([p], ctx);
    expect(text.charCodeAt(0)).toBe(0xfeff);

    const { header, rows } = parseCsv(text);
    expect(header).toEqual([...PRODUCT_CSV_HEADERS]);
    // 2 variant rows + 1 extra image row.
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toHaveLength(61);
  });

  it('formula-guards free-text cells but not the money columns', () => {
    const p = makeProduct({
      name: '=SUM(A1:A2)',
      variants: [makeVariant({ sku: '=HYPERLINK("x")' })],
    });

    const { rows } = parseCsv(encodeProductsCsv([p], ctx));
    const row = rows[0]!;
    // A leading quote makes a spreadsheet treat the cell as literal text.
    expect(cell(row, 'Title')).toBe("'=SUM(A1:A2)");
    expect(cell(row, 'SKU')).toBe("'=HYPERLINK(\"x\")");
    // A `'` on a price would import as text instead of a number.
    expect(cell(row, 'Price')).toBe('19.99');
  });
});

describe('countTags', () => {
  it('counts comma-separated non-empty tags', () => {
    expect(countTags('sale,new,featured')).toBe(3);
  });

  it('ignores empty and whitespace-only entries', () => {
    expect(countTags(' sale , , new ')).toBe(2);
  });

  it('returns 0 for null, empty, and whitespace-only input', () => {
    expect(countTags(null)).toBe(0);
    expect(countTags(undefined)).toBe(0);
    expect(countTags('')).toBe(0);
    expect(countTags('   ')).toBe(0);
    expect(countTags(' , , ')).toBe(0);
  });
});

describe('productContentMetafields', () => {
  it('exports each authored content field as one minshop metafield', () => {
    const p = makeProduct({
      id: 7,
      slug: 'lake-bracelet',
      short_description: 'Blue-green stones on a warm woven cord.',
      specs_json: JSON.stringify([{ name: 'Item Type', value: 'Bracelet' }]),
      design_story: '## Inspiration\n\nA still lake at dusk.',
    });

    const rows = productContentMetafields(p);

    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.resource_kind).toBe('product');
      expect(row.resource_id).toBe(7);
      expect(row.namespace).toBe('minshop');
    }
    expect(rows[0]!.key).toBe('short_description');
    expect(JSON.parse(rows[0]!.value_json)).toBe('Blue-green stones on a warm woven cord.');
    expect(rows[1]!.key).toBe('specs');
    expect(JSON.parse(rows[1]!.value_json)).toEqual([{ name: 'Item Type', value: 'Bracelet' }]);
    expect(rows[2]!.key).toBe('design_story');
    expect(JSON.parse(rows[2]!.value_json)).toBe('## Inspiration\n\nA still lake at dusk.');
  });

  it('an old product with no new fields exports zero metafields', () => {
    expect(productContentMetafields(makeProduct())).toEqual([]);
  });

  it('empty fields produce no entries — never empty metafields', () => {
    const rows = productContentMetafields(
      makeProduct({ short_description: '   ', design_story: '', specs_json: null }),
    );
    expect(rows).toEqual([]);
  });

  it('drops malformed specs instead of migrating garbage', () => {
    const rows = productContentMetafields(makeProduct({ specs_json: '{not json' }));
    expect(rows).toEqual([]);
  });
});
