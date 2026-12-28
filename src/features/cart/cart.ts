import type { AstroCookies } from 'astro';
import type { D1Database } from '@cloudflare/workers-types';
import { getProductsByPublicIds, type Product } from '../products/db';
import {
  getActiveExtrasByPublicIds,
  optionsForProducts,
  type ProductVariant,
  type ProductExtra,
} from '../products/variants';
import { cartKey, lineUnitPriceCents, noteDigest, parseCartKey } from './key';
import { availableStock } from '../products/stock';
import { isStoredItemNote, parseItemNote } from '../orders/itemNote.ts';
import { isCustomSizeVariant } from '../products/braceletSize';
import { selectProductOptions } from '../products/options';
import { styleImages } from '../products/styles';

const COOKIE = 'cart';
/** Script-readable item count (see writeCart). Mirrors COOKIE's lifetime. */
export const COUNT_COOKIE = 'cart_n';
const MAX_QTY = 99;
/**
 * Cookie format version. v2 = public-ID line keys stored as {v: 2, items: {key: qty}}.
 * Pre-cutover cookies were a bare {key: qty} map with numeric keys and have no
 * `v` marker, so they fail the version check and read as an empty cart — the
 * numeric parser is gone for good, not grandfathered.
 *
 * Item notes were added INSIDE v2 rather than as v3, on purpose: a cookie
 * without notes is byte-for-byte what it always was, and one WITH notes differs
 * only by an optional `notes` map plus a `@digest` segment on those line keys.
 * A pre-notes build rejects exactly those keys and ignores the map, so rolling
 * the code back costs a shopper their noted lines, not their whole cart.
 */
const CART_VERSION = 2;

/**
 * Upper bound on the ENCODED cart cookie. Browsers silently drop a cookie past
 * roughly 4 KiB — the whole `Set-Cookie`, name and attributes included — which
 * would empty the cart instead of refusing one add. Notes are buyer text and
 * CJK costs nine encoded bytes a character, so the bound has to be checked
 * against the encoded bytes, not a count of lines. The margin below 4096 covers
 * the name and attributes this cookie is set with.
 */
export const MAX_CART_COOKIE_BYTES = 3800;

/** The cart: line keys → quantity, plus the note each noted line carries. */
export interface Cart {
  /** line key → quantity. Key format: see cart/key.ts. */
  items: Record<string, number>;
  /**
   * line key → the buyer's note for that line. Only ever holds keys that are in
   * `items` AND whose key carries a note digest; absent when nothing is noted.
   */
  notes: Record<string, string>;
}

export const emptyCart = (): Cart => ({ items: {}, notes: {} });

export interface CartLine {
  key: string; // the exact cart key (for update/remove)
  product: Product;
  variant: ProductVariant | null;
  style: ProductVariant | null;
  imageKey: string | null;
  customSize?: string;
  /**
   * True for a custom-size option whose line has no measurement. Only an old
   * cart (saved before the size field existed) can produce one; it is never
   * sold as an ordinary item — checkout refuses it and the cart asks the
   * shopper to remove and re-add the line.
   */
  customSizeMissing: boolean;
  extras: ProductExtra[];
  qty: number;
  /** The buyer's note for this line; absent when they left none. */
  note?: string;
  unitPriceCents: number; // variant/base + selected extras
  lineTotalCents: number;
  availableStock: number; // variant stock when a variant, else product stock
}

interface UnavailableStyleLine {
  key: string;
  name: string;
  slug: string | null;
}

export function readCart(cookies: AstroCookies): Cart {
  const raw = cookies.get(COOKIE);
  if (!raw) return emptyCart();
  try {
    const parsed = raw.json() as { v?: unknown; items?: unknown; notes?: unknown };
    if (!parsed || typeof parsed !== 'object' || parsed.v !== CART_VERSION) return emptyCart();
    return sanitize(parsed.items, parsed.notes);
  } catch {
    return emptyCart();
  }
}

/** The valid note stored for a line key, or null when it has none that is usable. */
function storedNote(notes: unknown, key: string): string | null {
  if (!notes || typeof notes !== 'object' || !Object.hasOwn(notes, key)) return null;
  const note = parseItemNote((notes as Record<string, unknown>)[key]);
  return note && isStoredItemNote(note) ? note : null;
}

/**
 * Keep only well-formed key→qty pairs, clamped — never trust the cookie. A line
 * whose key claims a note is kept only if a valid note is stored for it: selling
 * a customized item without its instructions is worse than dropping the line.
 * Notes attached to keys that are not lines, or whose key carries no digest, are
 * dropped rather than silently re-attached.
 */
function sanitize(items: unknown, notes: unknown): Cart {
  const out = emptyCart();
  if (items && typeof items === 'object') {
    for (const [k, v] of Object.entries(items as Record<string, unknown>)) {
      const qty = Number(v);
      const parsed = parseCartKey(k);
      if (!parsed || !Number.isInteger(qty) || qty <= 0) continue;
      if (parsed.noteDigest) {
        const note = storedNote(notes, k);
        if (note === null) continue;
        out.notes[k] = note;
      }
      out.items[k] = Math.min(qty, MAX_QTY);
    }
  }
  return out;
}

const hasNotes = (cart: Cart): boolean => Object.keys(cart.notes).length > 0;

/** Exactly the cookie value a cart serializes to (a string, so its size is measurable). */
export function cartCookieValue(cart: Cart): string {
  return JSON.stringify({
    v: CART_VERSION,
    items: cart.items,
    ...(hasNotes(cart) ? { notes: cart.notes } : {}),
  });
}

/** Encoded byte size of the cookie this cart would set — the number the limit applies to. */
export function cartCookieBytes(cart: Cart): number {
  return encodeURIComponent(cartCookieValue(cart)).length;
}

/**
 * Write the cart (and its companion count cookie). Returns false and writes
 * NOTHING when the cart would not fit the cookie limit — callers turn that into
 * a message the shopper can act on. Every shrinking change (remove, lower a
 * quantity) still fits, so an over-full cart can always be recovered.
 */
export function writeCart(cookies: AstroCookies, cart: Cart, secure: boolean): boolean {
  const value = cartCookieValue(cart);
  if (encodeURIComponent(value).length > MAX_CART_COOKIE_BYTES) return false;
  cookies.set(COOKIE, value, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure,
    maxAge: 60 * 60 * 24 * 30,
  });
  // Companion cookie holding ONLY the item count, readable by script so the
  // header badge renders with no request (the cart itself stays httpOnly, so a
  // reader learns "3 items" and nothing else). Written and cleared with the cart,
  // so the two share a lifetime and can't drift the way localStorage would.
  cookies.set(COUNT_COOKIE, String(cartCount(cart)), {
    path: '/',
    httpOnly: false,
    sameSite: 'lax',
    secure,
    maxAge: 60 * 60 * 24 * 30,
  });
  return true;
}

export function clearCart(cookies: AstroCookies): void {
  cookies.delete(COOKIE, { path: '/' });
  cookies.delete(COUNT_COOKIE, { path: '/' });
}

export function cartCount(cart: Cart): number {
  return Object.values(cart.items).reduce((sum, q) => sum + q, 0);
}

export interface AddToCart {
  productPublicId: string;
  variantPublicId: string | null;
  stylePublicId?: string | null;
  extraPublicIds: string[];
  /** A wrist measurement for a custom-size variant (already validated). */
  customSize?: string;
  /** Already validated: an integer from 1 to CART_QTY_MAX. */
  qty: number;
  /** Already normalized; '' or absent = no note. */
  note?: string;
}

/**
 * Add a line to a cart and return the result, or null when that cart would not
 * fit the cookie (in which case the original is left untouched).
 *
 * Merging is by line identity alone: same product, variant, extras AND the same
 * note add to one line's quantity; anything else — including two different
 * notes on an otherwise identical item — is its own line, so neither of a
 * shopper's two requests can overwrite the other. A note and no note are
 * different lines too: a plain item must not inherit its twin's instructions.
 */
export function addCartItem(cart: Cart, line: AddToCart): Cart | null {
  const next: Cart = { items: { ...cart.items }, notes: { ...cart.notes } };
  // The measurement is part of the line's identity: the same bracelet in 16.5 cm
  // and 17 cm are two different pieces and must never merge into one line.
  let key = cartKey(
    line.productPublicId,
    line.variantPublicId,
    line.extraPublicIds,
    line.customSize,
    null,
    line.stylePublicId,
  );
  if (line.note) {
    // Same note → the same key → merges. A key that is taken by a DIFFERENT
    // note can only be a digest collision: re-digest with the next salt until
    // the key is free or its stored text really is this note.
    for (let salt = 0; ; salt++) {
      const candidate = cartKey(
        line.productPublicId,
        line.variantPublicId,
        line.extraPublicIds,
        line.customSize ?? null,
        noteDigest(line.note!, salt),
        line.stylePublicId,
      );
      if (next.items[candidate] === undefined || next.notes[candidate] === line.note) {
        key = candidate;
        break;
      }
    }
    next.notes[key] = line.note;
  }
  next.items[key] = Math.min((next.items[key] ?? 0) + line.qty, MAX_QTY);
  return cartCookieBytes(next) <= MAX_CART_COOKIE_BYTES ? next : null;
}

/**
 * Resolve cart public IDs against D1 for current name/price/stock, dropping any
 * that are missing or inactive. One batched read per entity type; pricing always
 * comes from the DB, never the cookie.
 */
export async function resolveCart(
  db: D1Database,
  cart: Cart,
): Promise<{ lines: CartLine[]; subtotalCents: number; unavailableStyleLines: UnavailableStyleLine[] }> {
  const requested = Object.entries(cart.items).flatMap(([key, qty]) => {
    const parsed = parseCartKey(key);
    return parsed ? [{ key, qty, parsed }] : [];
  });
  const unavailableStyleLines: UnavailableStyleLine[] = [];
  if (requested.length === 0) return { lines: [], subtotalCents: 0, unavailableStyleLines };

  const [products, extras] = await Promise.all([
    getProductsByPublicIds(db, [...new Set(requested.map((line) => line.parsed.productPublicId))]),
    getActiveExtrasByPublicIds(
      db,
      requested.flatMap((line) => line.parsed.extraPublicIds),
    ),
  ]);
  const optionsByProduct = await optionsForProducts(db, products.map((product) => product.id));
  const requestedStyles = new Set(requested.map(({ parsed }) => parsed.stylePublicId));
  const styleIds = [...optionsByProduct.values()].flatMap(({ styles }) => styles
    .filter((style) => style.public_id && requestedStyles.has(style.public_id)).map((style) => style.id));
  const imageByStyle = new Map<number, string>();
  for (const image of await styleImages(db, styleIds)) {
    if (!imageByStyle.has(image.style_id)) imageByStyle.set(image.style_id, image.image_key);
  }
  const productsByPid = new Map(products.map((product) => [product.public_id, product]));
  const extrasByPid = new Map(extras.map((extra) => [extra.public_id, extra]));

  const lines: CartLine[] = [];
  for (const { key, qty, parsed } of requested) {
    const product = productsByPid.get(parsed.productPublicId);
    if (!product) {
      if (parsed.stylePublicId) unavailableStyleLines.push({ key, name: '', slug: null });
      continue;
    }
    // A line that claims a note but carries no usable text must not be sold as
    // the plain item: its buyer asked for something that has gone missing.
    const note = parsed.noteDigest ? cart.notes[key] : undefined;
    if (parsed.noteDigest && !isStoredItemNote(note)) continue;

    const options = optionsByProduct.get(product.id) ?? { styles: [], variants: [] };
    const selection = selectProductOptions(options,
      parsed.stylePublicId, parsed.variantPublicId);
    if ('error' in selection || (parsed.variantPublicId && !selection.variant)) {
      if (options.styles.length || parsed.stylePublicId) {
        const style = options.styles.find((row) => row.public_id === parsed.stylePublicId);
        const size = options.variants.find((row) => row.public_id === parsed.variantPublicId);
        unavailableStyleLines.push({ key, slug: product.slug, name: [product.name, style?.label, size?.label].filter(Boolean).join(' — ') });
      }
      continue;
    }
    const { style, variant, stockOption } = selection;
    // Extras: keep only the active ones that belong to this product.
    const lineExtras = parsed.extraPublicIds
      .map((pid) => extrasByPid.get(pid))
      .filter(
        (extra): extra is ProductExtra =>
          extra !== undefined && extra.product_id === product.id,
      );

    const unitPriceCents = lineUnitPriceCents(product.price_cents, stockOption, lineExtras);
    lines.push({
      key,
      product,
      variant,
      style,
      imageKey: style ? imageByStyle.get(style.id) ?? null : product.image_key,
      ...(parsed.customSize && isCustomSizeVariant(variant) ? { customSize: parsed.customSize } : {}),
      customSizeMissing: isCustomSizeVariant(variant) && !parsed.customSize,
      extras: lineExtras,
      qty,
      ...(note ? { note } : {}),
      unitPriceCents,
      lineTotalCents: unitPriceCents * qty,
      availableStock: availableStock(product, stockOption),
    });
  }
  const subtotalCents = lines.reduce((sum, l) => sum + l.lineTotalCents, 0);
  return { lines, subtotalCents, unavailableStyleLines };
}

export const CART_QTY_MAX = MAX_QTY;

/**
 * The first cart line that needs a wrist measurement and does not have one
 * (a cart saved before the size field existed), or null. Checkout refuses such
 * a cart instead of selling the item as if it were an ordinary size.
 */
export function firstMissingCustomSize(lines: readonly CartLine[]): CartLine | null {
  return lines.find((line) => line.customSizeMissing) ?? null;
}

/**
 * Quantity for an add-to-cart request. Absent → 1 (a page cached before the
 * quantity control, or a client that never sends one). Anything else must be a
 * plain whole number from 1 to the line maximum: 0, negatives, decimals,
 * exponents, and over-large values are refused rather than quietly turned into
 * a different order than the shopper asked for.
 */
/**
 * Identity of the finite inventory pool a line draws on, mirroring
 * `availableStock`: a style has its own pool, a non-shared variant has its
 * own, and everything else (shared variants, no variant) draws on the
 * product pool. Two lines compete for stock exactly when their pool IDs match.
 */
export function stockPoolId(
  productPublicId: string,
  style: { public_id: string | null } | null | undefined,
  variant: { public_id: string | null; stock_shared?: number } | null | undefined,
): string {
  if (style?.public_id) return `${productPublicId}:style:${style.public_id}`;
  if (variant?.public_id && variant.stock_shared !== 1) {
    return `${productPublicId}:variant:${variant.public_id}`;
  }
  return `${productPublicId}:product`;
}

/** Quantity already in the cart drawing on one stock pool (optionally ignoring one line). */
export function poolQuantity(
  lines: readonly Pick<CartLine, 'key' | 'product' | 'style' | 'variant' | 'qty'>[],
  poolId: string,
  excludeKey?: string,
): number {
  return lines.reduce(
    (sum, line) =>
      line.key !== excludeKey &&
      stockPoolId(line.product.public_id ?? '', line.style, line.variant) === poolId
        ? sum + line.qty
        : sum,
    0,
  );
}

/** Total units across resolved lines — the checkout "N items" figure. */
export function totalQuantity(lines: readonly { qty: number }[]): number {
  return lines.reduce((sum, line) => sum + line.qty, 0);
}

/** True when any line asks for more than its pool holds (sold out included). */
export function hasStockShortage(
  lines: readonly Pick<CartLine, 'key' | 'product' | 'style' | 'variant' | 'qty' | 'availableStock'>[],
): boolean {
  const seen = new Set<string>();
  for (const line of lines) {
    const poolId = stockPoolId(line.product.public_id ?? '', line.style, line.variant);
    if (seen.has(poolId)) continue;
    seen.add(poolId);
    if (poolQuantity(lines, poolId) > line.availableStock) return true;
  }
  return false;
}

export function parseAddQuantity(raw: unknown): number | null {
  if (raw == null) return 1;
  if (typeof raw !== 'string' || !/^\d{1,3}$/.test(raw.trim())) return null;
  const qty = Number(raw.trim());
  return Number.isInteger(qty) && qty >= 1 && qty <= MAX_QTY ? qty : null;
}
