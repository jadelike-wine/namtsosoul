/**
 * Cart-line keys + line pricing. A line is a product, optionally a chosen variant,
 * and a set of selected extras — so two of the same product with different
 * variant/extras are distinct lines. Pure (no bindings) so it's unit-testable and
 * shared by the cookie parser, the add-to-cart route, and checkout.
 *
 * Key format: product[:variant][#extra,extra,…][~wrist measurement]
 *   "prod_x"                     product, no variant, no extras
 *   "prod_x:var_y"               product + variant
 *   "prod_x#xtra_a,xtra_b"       product + extras (no variant)
 *   "prod_x:var_y#xtra_a,xtra_b" product + variant + extras
 * Extras are de-duped + sorted so the same selection always yields the same key.
 * Legacy numeric keys are NOT parsed — they fail validation and the line drops.
 */
import { parsePublicId } from '../ids/publicId.ts';
import { parseEncodedSize } from '../products/braceletSize';

export interface ParsedKey {
  productPublicId: string;
  variantPublicId: string | null;
  extraPublicIds: string[];
  customSize?: string;
}

/** Canonical extras list: valid xtra_ IDs only, de-duped, sorted lexicographically. */
const canonicalExtras = (xs: string[]): string[] =>
  [...new Set(xs.map((x) => parsePublicId(x, 'extra')).filter((x): x is string => x !== null))].sort();

/** Build the canonical cart key for a product + optional variant + extras. */
export function cartKey(
  productPublicId: string,
  variantPublicId?: string | null,
  extraPublicIds: string[] = [],
  customSize?: string | null,
): string {
  let key = productPublicId;
  if (variantPublicId) key += `:${variantPublicId}`;
  const ex = canonicalExtras(extraPublicIds);
  if (ex.length) key += `#${ex.join(',')}`;
  if (customSize && parseEncodedSize(customSize) === customSize) key += `~${customSize}`;
  return key;
}

/** Parse a cart key back to its parts, or null if ANY part is malformed (never trust cookies). */
export function parseCartKey(key: string): ParsedKey | null {
  const [base, sizePart, sizeSpill] = key.split('~');
  if (sizeSpill !== undefined || (sizePart !== undefined && parseEncodedSize(sizePart) !== sizePart)) return null;
  const [left, extrasPart, spill] = base.split('#');
  if (spill !== undefined) return null; // more than one '#' → malformed
  const [pidStr, vidStr, extra] = left.split(':');
  if (extra !== undefined) return null; // more than one ':' → malformed

  const productPublicId = parsePublicId(pidStr, 'product');
  if (!productPublicId) return null;

  let variantPublicId: string | null = null;
  if (vidStr !== undefined) {
    variantPublicId = parsePublicId(vidStr, 'variant');
    if (!variantPublicId) return null;
  }

  let extraPublicIds: string[] = [];
  if (extrasPart !== undefined) {
    const parts = extrasPart.split(',');
    extraPublicIds = canonicalExtras(parts);
    if (extraPublicIds.length !== new Set(parts).size) return null; // any invalid extra → reject
    if (extraPublicIds.length === 0) return null; // bare '#' → malformed
  }
  if (sizePart && !variantPublicId) return null;
  return { productPublicId, variantPublicId, extraPublicIds, ...(sizePart ? { customSize: sizePart } : {}) };
}

/**
 * Unit price for a line: the chosen variant's price (or the product base when
 * there's no variant) plus the sum of selected extra deltas.
 */
export function lineUnitPriceCents(
  baseCents: number,
  variant: { price_cents: number } | null,
  extras: { price_delta_cents: number }[],
): number {
  const base = variant ? variant.price_cents : baseCents;
  return base + extras.reduce((sum, e) => sum + e.price_delta_cents, 0);
}
