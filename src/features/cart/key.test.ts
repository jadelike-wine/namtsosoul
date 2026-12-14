import { describe, it, expect } from 'vitest';
import { cartKey, lineUnitPriceCents, noteDigest, parseCartKey } from './key';

const P = 'prod_k7m2qx8vn6';
const V = 'var_n9fx2km7qc';
const XA = 'xtra_0000000000';
const XB = 'xtra_q3vr8jm2np';

describe('cartKey', () => {
  it('plain product (no variant/extras)', () => {
    expect(cartKey(P)).toBe(P);
    expect(cartKey(P, null, [])).toBe(P);
  });
  it('with a variant', () => {
    expect(cartKey(P, V)).toBe(`${P}:${V}`);
  });
  it('with extras (de-duped + sorted)', () => {
    expect(cartKey(P, null, [XB, XA, XB])).toBe(`${P}#${XA},${XB}`);
  });
  it('with variant + extras', () => {
    expect(cartKey(P, V, [XB, XA])).toBe(`${P}:${V}#${XA},${XB}`);
  });
  it('drops an empty/invalid variant', () => {
    expect(cartKey(P, null)).toBe(P);
    expect(cartKey(P, '')).toBe(P);
  });
  it('keeps distinct custom measurements on separate cart lines', () => {
    const first = cartKey(P, V, [XA], '16.5cm');
    expect(first).not.toBe(cartKey(P, V, [XA], '17cm'));
    expect(parseCartKey(first)).toEqual({ productPublicId: P, variantPublicId: V, extraPublicIds: [XA], customSize: '16.5cm' });
    expect(parseCartKey(`${P}:${V}~0cm`)).toBeNull();
    expect(parseCartKey(`${P}~16cm`)).toBeNull();
    expect(parseCartKey(`${P}:${V}~16cm~17cm`)).toBeNull();
  });
});

describe('parseCartKey', () => {
  it('round-trips every shape', () => {
    for (const [pid, vid, ex] of [
      [P, null, []],
      [P, V, []],
      [P, null, [XA, XB]],
      [P, V, [XA, XB]],
    ] as const) {
      const parsed = parseCartKey(cartKey(pid, vid, [...ex]));
      expect(parsed).toEqual({
        productPublicId: pid,
        variantPublicId: vid,
        extraPublicIds: [...ex],
      });
    }
  });
  it('rejects legacy numeric keys', () => {
    expect(parseCartKey('5')).toBeNull();
    expect(parseCartKey('5:12')).toBeNull();
    expect(parseCartKey('5:12#3,7')).toBeNull();
  });
  it('rejects malformed keys', () => {
    expect(parseCartKey('abc')).toBeNull();
    expect(parseCartKey('')).toBeNull();
    expect(parseCartKey(`${P}:${V}:${V}`)).toBeNull(); // more than one ':'
    expect(parseCartKey(`${P}#${XA}#${XB}`)).toBeNull(); // more than one '#'
    expect(parseCartKey(`${P}:`)).toBeNull(); // empty variant part
    expect(parseCartKey(`${P}#`)).toBeNull(); // empty extras part
  });
  it('rejects wrong-prefix parts (a variant is never a product)', () => {
    expect(parseCartKey(V)).toBeNull();
    expect(parseCartKey(`${P}:${XA}`)).toBeNull();
    expect(parseCartKey(`${P}#${V}`)).toBeNull();
  });
  it('rejects the line when ANY extra is invalid', () => {
    expect(parseCartKey(`${P}#${XA},junk`)).toBeNull();
    expect(parseCartKey(`${P}#${XA},7`)).toBeNull();
  });
});

describe('item notes in cart keys', () => {
  const DIGEST = noteDigest('Gift wrap, please');

  it('fingerprints a note stably, differently per note, and differently per salt', () => {
    expect(DIGEST).toMatch(/^[0-9a-z]{14}$/);
    expect(noteDigest('Gift wrap, please')).toBe(DIGEST);
    expect(noteDigest('gift wrap, please')).not.toBe(DIGEST); // case is content
    expect(noteDigest('Gift wrap, please', 1)).not.toBe(DIGEST);
    expect(noteDigest('')).not.toBe(noteDigest('x'));
    // Non-ASCII is content too, and never leaks into the key as itself.
    expect(noteDigest('礼物包装')).toMatch(/^[0-9a-z]{14}$/);
  });

  it('appends the digest as the last segment and round-trips it', () => {
    const plain = cartKey(P, V, [XA], '16.5cm');
    const noted = cartKey(P, V, [XA], '16.5cm', DIGEST);
    expect(noted).toBe(`${plain}@${DIGEST}`);
    expect(parseCartKey(noted)).toEqual({
      productPublicId: P,
      variantPublicId: V,
      extraPublicIds: [XA],
      customSize: '16.5cm',
      noteDigest: DIGEST,
    });
    // Without options and without a size, the note still has its own line.
    expect(parseCartKey(cartKey(P, null, [], null, DIGEST))).toEqual({
      productPublicId: P,
      variantPublicId: null,
      extraPublicIds: [],
      noteDigest: DIGEST,
    });
  });

  it('keeps a noted line apart from the same item without a note', () => {
    expect(cartKey(P, V, [], null, DIGEST)).not.toBe(cartKey(P, V));
    // Two notes on one item are two lines, because their digests differ.
    expect(cartKey(P, V, [], null, noteDigest('a'))).not.toBe(cartKey(P, V, [], null, noteDigest('b')));
  });

  it('ignores a digest that is not well-formed instead of putting it in a key', () => {
    expect(cartKey(P, V, [], null, 'too-short')).toBe(cartKey(P, V));
    expect(cartKey(P, V, [], null, `${DIGEST}0`)).toBe(cartKey(P, V));
    expect(cartKey(P, V, [], null, DIGEST.toUpperCase())).toBe(cartKey(P, V));
    expect(cartKey(P, V, [], null, '')).toBe(cartKey(P, V));
  });

  it('rejects malformed note segments rather than merging them into a plain line', () => {
    // A line whose note marker cannot be understood must NOT fall back to the
    // same key as the plain item: that would silently drop the buyer's note.
    expect(parseCartKey(`${P}:${V}@`)).toBeNull();
    expect(parseCartKey(`${P}:${V}@nope`)).toBeNull();
    expect(parseCartKey(`${P}:${V}@${DIGEST}@${DIGEST}`)).toBeNull();
    expect(parseCartKey(`${P}:${V}@${DIGEST}~16cm`)).toBeNull(); // note is always last
    expect(parseCartKey(`Gift wrap, please`)).toBeNull(); // the text is never a key
    expect(parseCartKey(`${P}:${V}@${DIGEST}`)).not.toBeNull();
  });
});

describe('lineUnitPriceCents', () => {
  it('uses the base price when there is no variant', () => {
    expect(lineUnitPriceCents(2000, null, [])).toBe(2000);
  });
  it('uses the variant price (replaces base)', () => {
    expect(lineUnitPriceCents(2000, { price_cents: 2500 }, [])).toBe(2500);
  });
  it('adds extras on top', () => {
    expect(lineUnitPriceCents(2000, null, [{ price_delta_cents: 500 }, { price_delta_cents: 300 }])).toBe(2800);
  });
  it('variant + extras together', () => {
    expect(lineUnitPriceCents(2000, { price_cents: 2500 }, [{ price_delta_cents: 500 }])).toBe(3000);
  });
});
