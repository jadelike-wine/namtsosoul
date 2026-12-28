import { describe, it, expect } from 'vitest';
import type { AstroCookies } from 'astro';
import {
  addCartItem,
  CART_QTY_MAX,
  cartCookieBytes,
  cartCookieValue,
  cartCount,
  clearCart,
  emptyCart,
  hasStockShortage,
  MAX_CART_COOKIE_BYTES,
  parseAddQuantity,
  poolQuantity,
  stockPoolId,
  totalQuantity,
  readCart,
  writeCart,
  type Cart,
} from './cart';
import { cartKey, noteDigest, parseCartKey } from './key';
import { MAX_ITEM_NOTE_LENGTH } from '../orders/itemNote';

const P = 'prod_k7m2qx8vn6';
const P2 = 'prod_zzzzzzzzzz';
const V = 'var_n9fx2km7qc';
const V2 = 'var_0000000000';

/** In-memory AstroCookies stand-in: serves what was set, like a cookie jar. */
class CookieJar {
  readonly jar = new Map<string, { value: string; options: Record<string, unknown> }>();
  get cookies(): AstroCookies {
    return {
      get: (name: string) => {
        const entry = this.jar.get(name);
        return entry
          ? { value: entry.value, json: () => JSON.parse(entry.value) }
          : undefined;
      },
      set: (name: string, value: string, options: Record<string, unknown>) => {
        this.jar.set(name, { value, options });
      },
      delete: (name: string) => {
        this.jar.delete(name);
      },
    } as unknown as AstroCookies;
  }
  /** Serve one raw `cart` cookie value, as a request would. */
  static withCart(value: unknown): CookieJar {
    const jar = new CookieJar();
    jar.jar.set('cart', { value: JSON.stringify(value), options: {} });
    return jar;
  }
}

const line = (overrides: Partial<Parameters<typeof addCartItem>[1]> = {}) => ({
  productPublicId: P,
  variantPublicId: null,
  extraPublicIds: [],
  qty: 1,
  ...overrides,
});

/** The key a noted line is stored under inside a cart. */
const keysOf = (cart: Cart) => Object.keys(cart.items).sort();

describe('cartCount', () => {
  it('sums line quantities', () => {
    expect(cartCount({ items: { [P]: 2, [`${P}:${V}`]: 3 }, notes: {} })).toBe(5);
  });

  it('is 0 for an empty cart', () => {
    expect(cartCount(emptyCart())).toBe(0);
  });
});

describe('readCart (cookie v2)', () => {
  it('reads a v2 cookie of public-ID keys', () => {
    expect(readCart(CookieJar.withCart({ v: 2, items: { [P]: 2, [`${P}:${V}`]: 1 } }).cookies)).toEqual({
      items: { [P]: 2, [`${P}:${V}`]: 1 },
      notes: {},
    });
  });

  it('writes a cart without notes back as exactly the cookie it always was', () => {
    // A shopper whose cart holds no notes gets a byte-identical cookie, so the
    // notes feature cannot disturb an existing cart.
    const raw = '{"v":2,"items":{"prod_k7m2qx8vn6":2}}';
    const jar = new CookieJar();
    jar.jar.set('cart', { value: raw, options: {} });
    const cart = readCart(jar.cookies);
    expect(cartCookieValue(cart)).toBe(raw);
  });

  it('expires a pre-cutover cookie (bare map, no version marker)', () => {
    expect(readCart(CookieJar.withCart({ '5': 2, '5:12#3,7': 1 }).cookies)).toEqual(emptyCart());
  });

  it('expires any other cookie version', () => {
    expect(readCart(CookieJar.withCart({ v: 1, items: { [P]: 2 } }).cookies)).toEqual(emptyCart());
    expect(readCart(CookieJar.withCart({ v: 3, items: { [P]: 2 } }).cookies)).toEqual(emptyCart());
  });

  it('drops numeric legacy keys even inside a v2 envelope', () => {
    expect(readCart(CookieJar.withCart({ v: 2, items: { '5': 2, [P]: 1 } }).cookies)).toEqual({
      items: { [P]: 1 },
      notes: {},
    });
  });

  it('drops malformed quantities and clamps oversized ones', () => {
    expect(
      readCart(CookieJar.withCart({ v: 2, items: { [P]: 'x', [`${P}:${V}`]: 500 } }).cookies),
    ).toEqual({ items: { [`${P}:${V}`]: 99 }, notes: {} });
  });

  it('is empty for a missing or non-object cookie', () => {
    expect(readCart(new CookieJar().cookies)).toEqual(emptyCart());
    expect(readCart(CookieJar.withCart('nope').cookies)).toEqual(emptyCart());
    expect(readCart(CookieJar.withCart({ v: 2, items: 'nope' }).cookies)).toEqual(emptyCart());
  });
});

describe('readCart with item notes', () => {
  const NOTE = 'Gift wrap, please';
  const notedKey = cartKey(P, V, [], null, noteDigest(NOTE));

  it('reads a noted line together with its note', () => {
    const cart = readCart(
      CookieJar.withCart({ v: 2, items: { [notedKey]: 2, [P]: 1 }, notes: { [notedKey]: NOTE } }).cookies,
    );
    expect(cart).toEqual({ items: { [notedKey]: 2, [P]: 1 }, notes: { [notedKey]: NOTE } });
  });

  it('drops a line whose note is missing — never sells a customized item as plain', () => {
    const cart = readCart(CookieJar.withCart({ v: 2, items: { [notedKey]: 2, [P]: 1 }, notes: {} }).cookies);
    expect(cart).toEqual({ items: { [P]: 1 }, notes: {} });
  });

  it('drops a line whose stored note is unusable (blank, not text, too long)', () => {
    for (const bad of ['', '   ', 42, null, 'x'.repeat(MAX_ITEM_NOTE_LENGTH + 1)]) {
      const cart = readCart(
        CookieJar.withCart({ v: 2, items: { [notedKey]: 1 }, notes: { [notedKey]: bad } }).cookies,
      ).items;
      expect(cart).toEqual({});
    }
  });

  it('drops notes that are attached to nothing, or to a line that claims none', () => {
    // A note on an un-noted key, or on a key that is not in the cart, must not
    // be carried along and later matched to some other line.
    const cart = readCart(
      CookieJar.withCart({
        v: 2,
        items: { [P]: 1 },
        notes: { [P]: 'stray', [notedKey]: 'orphan' },
      }).cookies,
    );
    expect(cart).toEqual({ items: { [P]: 1 }, notes: {} });
  });

  it('normalizes the note text it reads back, because the cookie is not trusted', () => {
    const cart = readCart(
      CookieJar.withCart({ v: 2, items: { [notedKey]: 1 }, notes: { [notedKey]: `  ${NOTE}\r\n` } }).cookies,
    );
    expect(cart.notes[notedKey]).toBe(NOTE);
  });

  it('drops a line whose note marker is malformed instead of turning it into the plain item', () => {
    for (const key of [`${P}:${V}@`, `${P}:${V}@nope`, `${P}:${V}@${noteDigest(NOTE)}@x`]) {
      expect(parseCartKey(key)).toBeNull();
      expect(readCart(CookieJar.withCart({ v: 2, items: { [key]: 1 }, notes: {} }).cookies).items).toEqual({});
    }
  });
});

describe('addCartItem — what makes one line', () => {
  const NOTE = 'Gift wrap, please';
  const OTHER = '16.5 cm wrist';

  const add = (cart: Cart, overrides: Partial<Parameters<typeof addCartItem>[1]> = {}) =>
    addCartItem(cart, line(overrides))!;

  it('adds one of a plain product when no quantity is given', () => {
    expect(add(emptyCart())).toEqual({ items: { [P]: 1 }, notes: {} });
  });

  it('adds the requested quantity to a new line', () => {
    expect(add(emptyCart(), { qty: 3 })).toEqual({ items: { [P]: 3 }, notes: {} });
  });

  it('adds onto the quantity a line already has', () => {
    const cart = add(add(emptyCart(), { qty: 2 }), { qty: 3 });
    expect(cart.items[P]).toBe(5);
    expect(cartCount(cart)).toBe(5);
  });

  it('counts variants, and different extras, as different lines', () => {
    const cart = add(add(emptyCart(), { variantPublicId: V, qty: 2 }), { variantPublicId: V2, qty: 4 });
    expect(cart.items).toEqual({ [`${P}:${V}`]: 2, [`${P}:${V2}`]: 4 });
    const withExtras = add(emptyCart(), { variantPublicId: V, extraPublicIds: ['xtra_0000000000'], qty: 2 });
    expect(withExtras.items[`${P}:${V}#xtra_0000000000`]).toBe(2);
  });

  it('merges the same item with the SAME note, adding the quantities', () => {
    const cart = add(add(emptyCart(), { note: NOTE, qty: 2 }), { note: NOTE, qty: 3 });
    const [key] = keysOf(cart);
    expect(keysOf(cart)).toHaveLength(1);
    expect(cart.items[key]).toBe(5);
    expect(cart.notes[key]).toBe(NOTE);
  });

  it('never merges the same item with a DIFFERENT note — both requests survive', () => {
    const cart = add(add(emptyCart(), { note: NOTE, qty: 1 }), { note: OTHER, qty: 2 });
    expect(keysOf(cart)).toHaveLength(2);
    expect(Object.values(cart.notes).sort()).toEqual([NOTE, OTHER].sort());
    const [first, second] = keysOf(cart);
    expect(cart.items[first!]).toBe(1);
    expect(cart.items[second!]).toBe(2);
  });

  it('treats a note and no note as different lines', () => {
    const cart = add(add(emptyCart(), { note: NOTE }), {});
    expect(keysOf(cart)).toHaveLength(2);
    expect(cart.items[P]).toBe(1);
    expect(cart.notes[P]).toBeUndefined();
  });

  it('treats a blank note as no note at all', () => {
    const cart = add(add(emptyCart(), {}), { note: '' });
    expect(cart).toEqual({ items: { [P]: 2 }, notes: {} });
  });

  it('keeps the same custom size on one line and a different size on its own', () => {
    const cart = add(add(emptyCart(), { customSize: '16.5cm', qty: 2 }), { customSize: '16.5cm', qty: 1 });
    expect(keysOf(cart)).toEqual([`${P}~16.5cm`]);
    expect(cart.items[`${P}~16.5cm`]).toBe(3);

    const twoSizes = add(cart, { customSize: '17cm', qty: 1 });
    expect(keysOf(twoSizes).sort()).toEqual([`${P}~16.5cm`, `${P}~17cm`].sort());
  });

  it('treats a custom size, no size and a note as independent axes of the line', () => {
    const cart = add(add(add(emptyCart(), { customSize: '16.5cm' }), { customSize: '16.5cm', note: NOTE }), {});
    expect(keysOf(cart)).toHaveLength(3);
    // Same size + same note merges as usual.
    const merged = add(cart, { customSize: '16.5cm', note: NOTE, qty: 2 });
    const notedKey = keysOf(cart).find((key) => cart.notes[key] === NOTE)!;
    expect(merged.items[notedKey]).toBe(3);
  });

  it('keeps the same note on different items, or variants, on separate lines', () => {
    const cart = add(add(emptyCart(), { note: NOTE }), { note: NOTE, productPublicId: P2 });
    expect(keysOf(cart)).toHaveLength(2);
    const sized = add(add(emptyCart(), { note: NOTE, variantPublicId: V }), { note: NOTE, variantPublicId: V2 });
    expect(keysOf(sized)).toHaveLength(2);
  });

  it('does not leave a note behind that could be matched to another line', () => {
    const cart = add(emptyCart(), { note: NOTE });
    expect(Object.keys(cart.notes)).toEqual(keysOf(cart));
  });

  it('caps a line at the maximum quantity', () => {
    const cart = add(add(emptyCart(), { qty: CART_QTY_MAX }), { qty: 5 });
    expect(cart.items[P]).toBe(CART_QTY_MAX);
  });

  it('does not merge two different notes even when their digests collide', () => {
    // Simulate a digest collision: the key the new note would hash to is
    // already taken by a line whose stored text is something else. The add must
    // step aside to a fresh key rather than pile onto that line.
    const collidingKey = cartKey(P, null, [], null, noteDigest(NOTE));
    const cart = addCartItem(
      { items: { [collidingKey]: 1 }, notes: { [collidingKey]: 'a different request' } },
      line({ note: NOTE, qty: 2 }),
    )!;
    expect(keysOf(cart)).toHaveLength(2);
    expect(cart.items[collidingKey]).toBe(1);
    expect(cart.notes[collidingKey]).toBe('a different request');
    const own = keysOf(cart).find((key) => key !== collidingKey)!;
    expect(cart.items[own]).toBe(2);
    expect(cart.notes[own]).toBe(NOTE);
  });

  it('does not mutate the cart it was given', () => {
    const original = add(emptyCart(), { note: NOTE });
    const snapshot = structuredClone(original);
    add(original, { note: OTHER, qty: 3 });
    expect(original).toEqual(snapshot);
  });
});

describe('the cart cookie size limit', () => {
  const longNote = '礼'.repeat(MAX_ITEM_NOTE_LENGTH); // 9 encoded bytes a character

  it('counts ENCODED bytes, which is what the browser limits', () => {
    const cart = addCartItem(emptyCart(), line({ note: '礼' }))!;
    const bytes = cartCookieBytes(cart);
    expect(cartCookieValue(cart).length).toBeLessThan(bytes);
    expect(bytes).toBe(encodeURIComponent(cartCookieValue(cart)).length);
  });

  it('fits a long note on its own, but refuses the cart once the cookie would overflow', () => {
    let cart = emptyCart();
    const added: (Cart | null)[] = [];
    // One long CJK note costs ~2.7 KB encoded: the first fits, later ones do not.
    for (let index = 0; index < 4; index++) {
      // Distinct notes, so each is its own line.
      const note = `${index}`.padEnd(2, '0') + longNote.slice(2);
      const next = addCartItem(cart, line({ note }));
      added.push(next);
      if (next) cart = next;
    }
    expect(added[0]).not.toBeNull();
    expect(added.some((result) => result === null)).toBe(true);
    expect(cartCookieBytes(cart)).toBeLessThanOrEqual(MAX_CART_COOKIE_BYTES);
  });

  it('refuses an add that would not fit and leaves the cart exactly as it was', () => {
    const full = addCartItem(emptyCart(), line({ note: longNote }))!;
    const next = addCartItem(full, line({ note: `x${longNote.slice(1)}`, productPublicId: P2 }));
    expect(next).toBeNull();
    expect(cartCookieBytes(full)).toBeGreaterThan(MAX_CART_COOKIE_BYTES - 1200);
    expect(cartCookieBytes(full)).toBeLessThanOrEqual(MAX_CART_COOKIE_BYTES);
  });

  it('writeCart writes nothing when the cart is over the limit', () => {
    // A browser silently DROPS an oversized cookie, which would empty the cart.
    const oversized: Cart = {
      items: { [P]: 1 },
      notes: { [P]: 'x'.repeat(MAX_CART_COOKIE_BYTES + 500) },
    };
    const jar = new CookieJar();
    expect(writeCart(jar.cookies, oversized, false)).toBe(false);
    expect(jar.jar.size).toBe(0);
  });

  it('an over-full cart can always be recovered by removing lines', () => {
    // Removing a line or lowering a quantity only shrinks the cookie, so
    // writeCart accepts exactly the changes a shopper needs to get unstuck.
    const oversized: Cart = { items: {}, notes: {} };
    for (let index = 0; index < 200; index++) {
      oversized.items[
        cartKey(`prod_${String(index).padStart(3, '0')}abcdefghj`, null, [], null, noteDigest(`note ${index}`))
      ] = 1;
    }
    expect(cartCookieBytes(oversized)).toBeGreaterThan(MAX_CART_COOKIE_BYTES);
    const jar = new CookieJar();
    expect(writeCart(jar.cookies, oversized, false)).toBe(false);
    for (const key of Object.keys(oversized.items).slice(0, 190)) delete oversized.items[key];
    expect(writeCart(jar.cookies, oversized, false)).toBe(true);
  });

  it('writeCart sets the cart and the count cookie, and clearCart removes both', () => {
    const jar = new CookieJar();
    const cart = addCartItem(emptyCart(), line({ note: 'Gift wrap', qty: 3 }))!;
    expect(writeCart(jar.cookies, cart, true)).toBe(true);
    expect(jar.jar.get('cart')?.options).toMatchObject({ httpOnly: true, sameSite: 'lax', secure: true, path: '/' });
    expect(jar.jar.get('cart_n')?.value).toBe('3');
    expect(JSON.parse(jar.jar.get('cart')!.value)).toEqual({
      v: 2,
      items: cart.items,
      notes: cart.notes,
    });
    clearCart(jar.cookies);
    expect(jar.jar.size).toBe(0);
  });
});

describe('parseAddQuantity', () => {
  it('defaults to 1 when the field is absent', () => {
    expect(parseAddQuantity(undefined)).toBe(1);
    expect(parseAddQuantity(null)).toBe(1);
  });

  it('accepts a whole number from 1 to the line maximum', () => {
    expect(parseAddQuantity('1')).toBe(1);
    expect(parseAddQuantity(' 3 ')).toBe(3);
    expect(parseAddQuantity(String(CART_QTY_MAX))).toBe(CART_QTY_MAX);
  });

  it('refuses everything else instead of turning it into a different order', () => {
    for (const bad of ['', ' ', '0', '-1', '1.5', '1e2', '0x2', 'abc', 'NaN', String(CART_QTY_MAX + 1), '999', '1\u00b2']) {
      expect(parseAddQuantity(bad), JSON.stringify(bad)).toBeNull();
    }
    // Only text is accepted: a crafted multipart field is not a number.
    expect(parseAddQuantity(3)).toBeNull();
    expect(parseAddQuantity(true)).toBeNull();
  });
});

describe('stock pools (add/update validation)', () => {
  const line = (key: string, qty: number, availableStock: number, extra: object = {}) => ({
    key,
    qty,
    availableStock,
    product: { public_id: P } as never,
    style: null,
    variant: null,
    ...extra,
  });

  it('styles and non-shared variants get their own pools; shared draws on the product', () => {
    expect(stockPoolId(P, { public_id: 'var_a' }, null)).not.toBe(stockPoolId(P, { public_id: 'var_b' }, null));
    expect(stockPoolId(P, null, { public_id: 'var_a', stock_shared: 0 })).not.toBe(stockPoolId(P, null, null));
    expect(stockPoolId(P, null, { public_id: 'var_a', stock_shared: 1 })).toBe(stockPoolId(P, null, null));
  });

  it('poolQuantity sums competing lines and can exclude the line being updated', () => {
    const lines = [line('a', 2, 5), line('b', 3, 5), line('c', 4, 5, { style: { public_id: 'var_s' } })];
    const pool = stockPoolId(P, null, null);
    expect(poolQuantity(lines, pool)).toBe(5);
    expect(poolQuantity(lines, pool, 'a')).toBe(3);
  });

  it('hasStockShortage catches sold-out and pooled over-stock, not exact fits', () => {
    expect(hasStockShortage([line('a', 1, 0)])).toBe(true);
    expect(hasStockShortage([line('a', 3, 5), line('b', 3, 5)])).toBe(true);
    expect(hasStockShortage([line('a', 3, 5), line('b', 2, 5)])).toBe(false);
    expect(hasStockShortage([])).toBe(false);
  });

  it('totalQuantity counts units, not lines', () => {
    expect(totalQuantity([{ qty: 2 }, { qty: 3 }])).toBe(5);
    expect(totalQuantity([])).toBe(0);
  });
});
