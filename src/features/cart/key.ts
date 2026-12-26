/**
 * Cart-line keys + line pricing. A line is a product, optionally a chosen variant,
 * a set of selected extras, a custom size, and an item note — so two of the same
 * product that differ in any of those are distinct lines. Pure (no bindings) so
 * it's unit-testable and shared by the cookie parser, the add-to-cart route, and
 * checkout.
 *
 * Key format: product[:variant][!style][#extra,extra,…][~wrist measurement][@note digest]
 *   "prod_x"                     product, no variant, no extras
 *   "prod_x:var_y"               product + variant
 *   "prod_x#xtra_a,xtra_b"       product + extras (no variant)
 *   "prod_x:var_y#xtra_a,xtra_b" product + variant + extras
 *   "prod_x:var_y@<digest>"      … plus a buyer's note for this line
 * Extras are de-duped + sorted so the same selection always yields the same key.
 * Malformed keys are NOT parsed — they fail validation and the line drops.
 *
 * A noted line carries only a DIGEST of its note in the key, never the text: the
 * same note must land on the same line (so quantities merge), different notes
 * must stay apart, and buyer text must not multiply the bytes of a cookie that
 * every request carries. The text itself lives beside the key in the cart. The
 * digest is not trusted on its own — addToCart also compares the stored text
 * before merging, so a collision costs a separate line, never a merged one.
 */
import { parsePublicId } from '../ids/publicId.ts';
import { parseEncodedSize } from '../products/braceletSize';

export interface ParsedKey {
  productPublicId: string;
  variantPublicId: string | null;
  stylePublicId?: string;
  extraPublicIds: string[];
  customSize?: string;
  /** Present when the line carries a note; the note text is stored elsewhere. */
  noteDigest?: string;
}

const NOTE_DIGEST_RE = /^[0-9a-z]{14}$/;

/**
 * Short, stable fingerprint of a note. Deliberately NOT cryptographic and not a
 * security boundary — it only has to spread distinct notes across distinct keys.
 * `salt` yields a different digest for the same note, which is how addToCart
 * steps around a digest that is already taken by a different text.
 */
export function noteDigest(note: string, salt = 0): string {
  let a = (0x811c9dc5 ^ Math.imul(salt + 1, 0x01000193)) >>> 0;
  let b = (0x811c9dc5 ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  for (let i = 0; i < note.length; i++) {
    const code = note.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ (code + i), 0x85ebca6b) >>> 0;
  }
  return a.toString(36).padStart(7, '0') + b.toString(36).padStart(7, '0');
}

/** Canonical extras list: valid xtra_ IDs only, de-duped, sorted lexicographically. */
const canonicalExtras = (xs: string[]): string[] =>
  [...new Set(xs.map((x) => parsePublicId(x, 'extra')).filter((x): x is string => x !== null))].sort();

/**
 * Build the canonical cart key for a product + optional variant + extras.
 * `digest` is the note digest (see noteDigest), for a line that carries a note.
 */
export function cartKey(
  productPublicId: string,
  variantPublicId?: string | null,
  extraPublicIds: string[] = [],
  customSize?: string | null,
  digest?: string | null,
  stylePublicId?: string | null,
): string {
  let key = productPublicId;
  if (variantPublicId) key += `:${variantPublicId}`;
  if (stylePublicId) key += `!${stylePublicId}`;
  const ex = canonicalExtras(extraPublicIds);
  if (ex.length) key += `#${ex.join(',')}`;
  if (customSize && parseEncodedSize(customSize) === customSize) key += `~${customSize}`;
  if (digest && NOTE_DIGEST_RE.test(digest)) key += `@${digest}`;
  return key;
}

/** Parse a cart key back to its parts, or null if ANY part is malformed (never trust cookies). */
export function parseCartKey(key: string): ParsedKey | null {
  const [head, digest, digestSpill] = key.split('@');
  if (digestSpill !== undefined || (digest !== undefined && !NOTE_DIGEST_RE.test(digest))) return null;

  const [base, sizePart, sizeSpill] = head.split('~');
  if (sizeSpill !== undefined || (sizePart !== undefined && parseEncodedSize(sizePart) !== sizePart)) return null;
  const [left, extrasPart, spill] = base.split('#');
  if (spill !== undefined) return null; // more than one '#' → malformed
  const [productAndVariant, styleRaw, styleSpill] = left.split('!');
  const stylePublicId = parsePublicId(styleRaw, 'variant');
  if (styleSpill !== undefined || (styleRaw !== undefined && !stylePublicId)) return null;
  const [pidStr, vidStr, extra] = productAndVariant.split(':');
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
  return {
    productPublicId,
    variantPublicId,
    ...(stylePublicId ? { stylePublicId } : {}),
    extraPublicIds,
    ...(sizePart ? { customSize: sizePart } : {}),
    ...(digest ? { noteDigest: digest } : {}),
  };
}

/**
 * Unit price for a line: the chosen variant's price (or the product base when
 * there's no variant) plus the sum of selected extra deltas. A note is not part
 * of this: it never changes what a line costs.
 */
export function lineUnitPriceCents(
  baseCents: number,
  variant: { price_cents: number } | null,
  extras: { price_delta_cents: number }[],
): number {
  const base = variant ? variant.price_cents : baseCents;
  return base + extras.reduce((sum, e) => sum + e.price_delta_cents, 0);
}
