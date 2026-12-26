import { REDIRECT_CSV_HEADERS, INVENTORY_CSV_HEADERS } from './types';
import { encodeCsvDocument } from './csv';
import type { UrlAliasRow, ProductSnapshot } from './db';
import { styledExportVariants } from './products';

/**
 * URL redirects → Shopify official redirects CSV.
 *
 * Official format (sample-redirect-template.csv, 2 columns):
 *   Redirect from,Redirect to
 *
 * Rows come from `url_aliases` (renamed slugs, moved categories, deleted
 * pages). The `Redirect from` value is the LEGACY path (relative, no host)
 * because Shopify redirects are applied per-domain and the doc says to use
 * a relative URL for the primary domain. `Redirect to` is the new path —
 * absolute for cross-domain targets, relative otherwise.
 */

export function aliasToRedirectRow(a: UrlAliasRow): string[] {
  return [a.old_url, a.new_url];
}

export function encodeRedirectsCsv(aliases: UrlAliasRow[]): string {
  if (aliases.length === 0) {
    // Still emit the header so an empty store imports a valid (empty) file.
    return encodeCsvDocument(REDIRECT_CSV_HEADERS.map((h) => h), [], { bom: false });
  }
  return encodeCsvDocument(
    REDIRECT_CSV_HEADERS.map((h) => h),
    aliases.map(aliasToRedirectRow),
    { bom: false, unguarded: [0, 1] },
  );
}

/**
 * Inventory levels → Shopify official inventory CSV (5 columns, fresh-store
 * import pattern: On hand (new) carries the quantity, On hand (current) is
 * blank because the target store has no prior inventory to validate against).
 *
 * Shopify matches an inventory row to a variant BY SKU, so a row with a blank
 * SKU can never land on anything — it is dropped rather than emitted as a
 * no-op that looks like a successful import. The readiness check reports those
 * variants separately (`product.variant-missing-sku`), so nothing goes missing
 * silently. Products with no variants at all use the product-level stock under
 * a generated key (`prod-<id>`). Bin name stays blank: minshop has no bins.
 */

export function inventoryRows(
  products: ProductSnapshot[],
  locationName: string,
): string[][] {
  const rows: string[][] = [];
  for (const p of products) {
    const styled = styledExportVariants(p);
    if (styled) {
      for (const { sku, stock } of styled) rows.push([sku, locationName, '', '', String(stock)]);
    } else if (p.variants.length > 0) {
      for (const v of p.variants) {
        if (!v.sku) continue; // no key to match on — see the note above
        rows.push([v.sku, locationName, '', '', String(v.stock)]);
      }
    } else {
      rows.push([`prod-${p.id}`, locationName, '', '', String(p.stock)]);
    }
  }
  return rows;
}

export function encodeInventoryCsv(products: ProductSnapshot[], locationName: string): string {
  return encodeCsvDocument(
    INVENTORY_CSV_HEADERS.map((h) => h),
    inventoryRows(products, locationName),
    { unguarded: [0, 4] }, // SKU + quantity: no formula guard
  );
}
