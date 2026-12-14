import { describe, it, expect } from 'vitest';
import {
  aliasToRedirectRow,
  encodeRedirectsCsv,
  inventoryRows,
  encodeInventoryCsv,
} from './redirects';
import { parseCsv } from './csv';
import { REDIRECT_CSV_HEADERS, INVENTORY_CSV_HEADERS } from './types';
import type { ProductSnapshot, UrlAliasRow } from './db';
import type { ProductVariant } from '../products/variants';

function makeAlias(overrides: Partial<UrlAliasRow> = {}): UrlAliasRow {
  return {
    id: 1,
    resource_kind: 'product',
    resource_id: 1,
    old_url: '/products/old-slug',
    new_url: '/products/new-slug',
    created_at: '2026-01-01 00:00:00',
    ...overrides,
  };
}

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
    stock: 12,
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

describe('aliasToRedirectRow', () => {
  it('maps old_url → new_url verbatim, in that order', () => {
    expect(
      aliasToRedirectRow(
        makeAlias({ old_url: '/products/old-slug', new_url: '/products/new-slug' }),
      ),
    ).toEqual(['/products/old-slug', '/products/new-slug']);
  });
});

describe('encodeRedirectsCsv', () => {
  it('still emits a valid header-only file for an empty alias list', () => {
    const text = encodeRedirectsCsv([]);
    // No BOM here on purpose: the redirect file is byte-compared/validated
    // upstream, and a BOM before "Redirect from" would rename the column.
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
    expect(text).toBe('Redirect from,Redirect to');
    expect(text).not.toContain('\r\n');

    const { header, rows } = parseCsv(text);
    expect(header).toEqual([...REDIRECT_CSV_HEADERS]);
    expect(rows).toHaveLength(0);
  });

  it('writes one [from, to] row per alias, header first', () => {
    const { header, rows } = parseCsv(
      encodeRedirectsCsv([
        makeAlias({ id: 1, old_url: '/products/a', new_url: '/products/b' }),
        makeAlias({ id: 2, old_url: '/category/a', new_url: '/categories/a' }),
      ]),
    );

    expect(header).toEqual(['Redirect from', 'Redirect to']);
    expect(rows).toEqual([
      ['/products/a', '/products/b'],
      ['/category/a', '/categories/a'],
    ]);
  });

  it('never formula-guards either column', () => {
    const { rows } = parseCsv(
      encodeRedirectsCsv([makeAlias({ old_url: '=/old', new_url: '@new' })]),
    );
    // Shopify matches the path literally, so a `'` prefix would turn the
    // redirect into a 404 instead of a 301.
    expect(rows[0]).toEqual(['=/old', '@new']);
  });
});

describe('inventoryRows', () => {
  it('emits one row per variant that has a SKU, with the stock in "On hand (new)"', () => {
    const rows = inventoryRows(
      [
        makeProduct({
          id: 1,
          variants: [makeVariant({ id: 1, sku: 'SKU-RED', stock: 5 }), makeVariant({ id: 2, sku: 'SKU-BLUE', stock: 0 })],
        }),
      ],
      'Main Warehouse',
    );

    expect(rows).toEqual([
      ['SKU-RED', 'Main Warehouse', '', '', '5'],
      ['SKU-BLUE', 'Main Warehouse', '', '', '0'],
    ]);
  });

  it('skips a variant with no SKU, because Shopify matches inventory by SKU', () => {
    const rows = inventoryRows(
      [
        makeProduct({
          id: 1,
          variants: [makeVariant({ id: 1, sku: null, stock: 5 }), makeVariant({ id: 2, sku: 'SKU-B', stock: 3 })],
        }),
      ],
      'Main Warehouse',
    );

    // A blank-SKU row can never land on a variant, so emitting it would look
    // like a successful import while changing nothing.
    expect(rows).toHaveLength(1);
    expect(rows[0]![0]).toBe('SKU-B');
  });

  it('treats an empty-string SKU the same as a missing one', () => {
    const rows = inventoryRows(
      [makeProduct({ variants: [makeVariant({ sku: '' })] })],
      'Main Warehouse',
    );
    expect(rows).toEqual([]);
  });

  it('uses a prod-<id> key carrying the product stock when a product has no variants', () => {
    const rows = inventoryRows([makeProduct({ id: 42, stock: 9, variants: [] })], 'Main Warehouse');
    expect(rows).toEqual([['prod-42', 'Main Warehouse', '', '', '9']]);
  });

  it('keeps the product order and skips over variant-less products correctly', () => {
    const rows = inventoryRows(
      [
        makeProduct({ id: 1, variants: [makeVariant({ sku: 'A', stock: 1 })] }),
        makeProduct({ id: 2, stock: 7, variants: [] }),
      ],
      'Main Warehouse',
    );
    expect(rows.map((r) => r[0])).toEqual(['A', 'prod-2']);
  });
});

describe('encodeInventoryCsv', () => {
  it('emits the 5-column Shopify inventory header with the location in column 2', () => {
    const text = encodeInventoryCsv(
      [makeProduct({ variants: [makeVariant({ sku: 'SKU-RED', stock: 4 })] })],
      'Main Warehouse',
    );
    expect(text.charCodeAt(0)).toBe(0xfeff);

    const { header, rows } = parseCsv(text);
    expect(header).toEqual([...INVENTORY_CSV_HEADERS]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveLength(5);
    expect(rows[0]![INVENTORY_CSV_HEADERS.indexOf('SKU')]).toBe('SKU-RED');
    expect(rows[0]![INVENTORY_CSV_HEADERS.indexOf('Location')]).toBe('Main Warehouse');
    // minshop has no bin locations, and a fresh store has no prior count.
    expect(rows[0]![INVENTORY_CSV_HEADERS.indexOf('Bin name')]).toBe('');
    expect(rows[0]![INVENTORY_CSV_HEADERS.indexOf('On hand (current)')]).toBe('');
    expect(rows[0]![INVENTORY_CSV_HEADERS.indexOf('On hand (new)')]).toBe('4');
  });

  it('does not formula-guard the SKU or the quantity', () => {
    const { rows } = parseCsv(
      encodeInventoryCsv([makeProduct({ variants: [makeVariant({ sku: '=SKU', stock: 2 })] })], 'Main'),
    );
    // A `'` on the SKU would stop it matching the imported product.
    expect(rows[0]![0]).toBe('=SKU');
    expect(rows[0]![4]).toBe('2');
  });
});
