/**
 * Shopify-compatible constants: official CSV headers, limits, and status
 * strings. Sourced from the official Shopify product_template.csv and help
 * docs (see docs/shopify-data-mapping.md for the full source + date).
 *
 * LIMITS are the Shopify import limits that the readiness checker enforces:
 *   - variantOptions:   a product can have at most 3 variant options
 *   - variantCount:     a product can have at most 2000 variants
 *   - imageAlt:         alt text max 512 chars
 *   - seoTitle:         max 70 chars
 *   - seoDescription:   max 320 chars
 *   - tagsPerProduct:   max 250 tags per product
 *   - redirectLimit:    non-Plus stores: 100 000 redirects
 */

export const SHOPIFY_LIMITS = {
  maxVariantOptions: 3,
  maxVariantsPerProduct: 2000,
  imageAltMax: 512,
  seoTitleMax: 70,
  seoDescriptionMax: 320,
  maxTagsPerProduct: 250,
  redirectLimitFree: 100_000,
  redirectLimitPlus: 20_000_000,
} as const;

/**
 * Official 61-column Shopify product CSV template header, in canonical
 * import order. Sourced from help.shopify.com sample product_template.csv
 * (fetched 2025-06).
 *
 * The product-level fields (Title, Description, Vendor, …) appear only on the
 * first row of each product; variant-specific fields (SKU, Price, Stock, …)
 * appear on every row. The "URL handle" column repeats on each variant row
 * so Shopify knows which product the row belongs to.
 */
export const PRODUCT_CSV_HEADERS = [
  'Title',
  'URL handle',
  'Description',
  'Vendor',
  'Product category',
  'Type',
  'Tags',
  'Published on online store',
  'Status',
  'SKU',
  'Variant Barcodes',
  'Option1 name',
  'Option1 value',
  'Option1 Linked To',
  'Option2 name',
  'Option2 value',
  'Option2 Linked To',
  'Option3 name',
  'Option3 value',
  'Option3 Linked To',
  'Price',
  'Compare-at price',
  'Cost per item',
  'Charge tax',
  'Tax code',
  'Unit price total measure',
  'Unit price total measure unit',
  'Unit price base measure',
  'Unit price base measure unit',
  'Inventory tracker',
  'Inventory quantity',
  'Continue selling when out of stock',
  'Weight value (grams)',
  'Weight unit for display',
  'Requires shipping',
  'Fulfillment service',
  'Product image URL',
  'Image position',
  'Image alt text',
  'Variant image URL',
  'Gift card',
  'SEO title',
  'SEO description',
  'Color (product.metafields.shopify.color-pattern)',
  'Google Shopping / Google product category',
  'Google Shopping / Gender',
  'Google Shopping / Age group',
  'Google Shopping / Manufacturer part number (MPN)',
  'Google Shopping / Ad group name',
  'Google Shopping / Ads labels',
  'Google Shopping / Condition',
  'Google Shopping / Custom product',
  'Google Shopping / Custom label 0',
  'Google Shopping / Custom label 1',
  'Google Shopping / Custom label 2',
  'Google Shopping / Custom label 3',
  'Google Shopping / Custom label 4',
  'Packed product length',
  'Packed product width',
  'Packed product height',
  'Packed product dimension unit',
] as const;

/** Column indices that hold numbers or URLs and must NOT be formula-guarded. */
export const PRODUCT_CSV_UNGUARDED_INDICES = (() => {
  const header = PRODUCT_CSV_HEADERS as readonly string[];
  const skip = new Set([
    'Price',
    'Compare-at price',
    'Cost per item',
    'Inventory quantity',
    'Weight value (grams)',
    'Packed product length',
    'Packed product width',
    'Packed product height',
    'Product image URL',
    'Variant image URL',
  ]);
  const indices: number[] = [];
  header.forEach((h, i) => {
    if (skip.has(h)) indices.push(i);
  });
  return indices;
})();

/**
 * Official Shopify customer CSV header, in the exact order of the column
 * table on help.shopify.com/en/manual/customers/import-export-customers
 * (fetched 2025-06). "Email" is the required key. "Total Spent" and
 * "Total Orders" are export-only (Shopify ignores them on import), but we
 * fill them so the exported file stays a faithful, re-importable backup.
 */
export const CUSTOMER_CSV_HEADERS = [
  'First Name',
  'Last Name',
  'Email',
  'Accepts Email Marketing',
  'Default Address Company',
  'Default Address Address1',
  'Default Address Address2',
  'Default Address City',
  'Default Address Province Code',
  'Default Address Country Code',
  'Default Address Zip',
  'Default Address Phone',
  'Phone',
  'Accepts SMS Marketing',
  'Accepts WhatsApp Marketing',
  'Total Spent',
  'Total Orders',
  'Note',
  'Tax Exempt',
  'Tags',
] as const;

/** Shopify official redirect CSV — 2 columns. Sourced from the sample template
 *  at help.shopify.com/cdn/shopifycloud/product-knowledge/production/csv/sample-redirect-template.csv */
export const REDIRECT_CSV_HEADERS = ['Redirect from', 'Redirect to'] as const;

/**
 * Shopify official inventory CSV import header. Sourced from
 * help.shopify.com/en/manual/inventory-and-locations/setup/inventory-csv
 * (fetched 2025-06). The minimal import columns are:
 *   SKU | Location | Bin name | On hand (current) | On hand (new)
 *
 * For a FRESH store (minshop migrating in), "On hand (current)" is blank
 * (nothing exists yet) and "On hand (new)" carries the quantity to set.
 * That is the documented fresh-import pattern — no overwrite safety needed
 * because there is no pre-existing inventory.
 */
export const INVENTORY_CSV_HEADERS = [
  'SKU',
  'Location',
  'Bin name',
  'On hand (current)',
  'On hand (new)',
] as const;

/** Status strings Shopify accepts in the "Status" column of a product CSV. */
export const SHOPIFY_PRODUCT_STATUSES = ['active', 'draft', 'archived'] as const;
export type ShopifyProductStatus = (typeof SHOPIFY_PRODUCT_STATUSES)[number];
