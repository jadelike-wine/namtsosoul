import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import type { Product } from '../products/db';
import type { ProductExtra, ProductVariant } from '../products/variants';
import { cartKey, noteDigest } from './key';
import { firstMissingCustomSize, resolveCart, type Cart } from './cart';

/**
 * resolveCart is the single place a cookie cart becomes checkout lines, so the
 * rule that matters most is tested here against hand-built carts: a line that
 * claims a note must still HAVE it, or it does not reach checkout.
 *
 * The three reads are mocked to in-memory lookups; nothing here touches D1.
 */
const P = 'prod_k7m2qx8vn6';
const P2 = 'prod_zzzzzzzzzz';
const V = 'var_n9fx2km7qc';
const X = 'xtra_0000000000';

const product = (publicId: string, id: number, price: number): Product =>
  ({
    id,
    public_id: publicId,
    name: `Product ${id}`,
    slug: `product-${id}`,
    price_cents: price,
    stock: 20,
    active: 1,
  }) as unknown as Product;

const products = [product(P, 1, 1000), product(P2, 2, 500)];

const variants: ProductVariant[] = [
  {
    id: 11,
    public_id: V,
    product_id: 1,
    label: 'Customize',
    price_cents: 1200,
    stock: 5,
    sku: null,
    position: 0,
    active: 1,
    image_id: null,
    size_kind: 2,
    weight_grams: null,
    compare_at_cents: null,
    cost_cents: null,
    barcode: null,
  },
];

const extras: ProductExtra[] = [
  { id: 21, public_id: X, product_id: 1, label: 'Gift wrap', price_delta_cents: 300, position: 0, active: 1 },
];

vi.mock('../products/db', () => ({
  getProductsByPublicIds: vi.fn(async (_db: D1Database, ids: string[]) =>
    products.filter((row) => ids.includes(row.public_id!)),
  ),
}));

vi.mock('../products/variants', () => ({
  getActiveVariantsByPublicIds: vi.fn(async (_db: D1Database, ids: string[]) =>
    variants.filter((row) => ids.includes(row.public_id!)),
  ),
  getActiveExtrasByPublicIds: vi.fn(async (_db: D1Database, ids: string[]) =>
    extras.filter((row) => ids.includes(row.public_id!)),
  ),
  // Product 1 has a variant group, so a line of it must name a variant.
  productIdsWithActiveVariants: vi.fn(async (_db: D1Database, ids: number[]) =>
    new Set(ids.filter((id) => id === 1)),
  ),
}));

const db = {} as D1Database;

const cartOf = (items: Record<string, number>, notes: Record<string, string> = {}): Cart => ({ items, notes });

describe('resolveCart — notes reach checkout on the right line', () => {
  beforeEach(() => vi.clearAllMocks());

  it('attaches each line’s note to that line', async () => {
    const a = cartKey(P, V, [], null, noteDigest('16 cm'));
    const b = cartKey(P, V, [], null, noteDigest('17 cm'));
    const { lines, subtotalCents } = await resolveCart(
      db,
      cartOf({ [a]: 1, [b]: 2 }, { [a]: '16 cm', [b]: '17 cm' }),
    );
    expect(lines.map((line) => [line.key, line.note, line.qty])).toEqual([
      [a, '16 cm', 1],
      [b, '17 cm', 2],
    ]);
    // 3 × 1200: the note changes nothing about the price.
    expect(subtotalCents).toBe(3600);
  });

  it('keeps a noted line and its plain twin apart', async () => {
    const a = cartKey(P2, null, [], null, noteDigest('gift wrap'));
    const { lines } = await resolveCart(db, cartOf({ [a]: 1, [P2]: 4 }, { [a]: 'gift wrap' }));
    expect(lines.map((line) => line.note)).toEqual(['gift wrap', undefined]);
    expect(lines.map((line) => line.qty)).toEqual([1, 4]);
  });

  it('drops a line whose note text is gone — even when the cookie parser was bypassed', async () => {
    // Hand-built carts (and any future caller) get the same guarantee.
    const a = cartKey(P2, null, [], null, noteDigest('lost'));
    const { lines } = await resolveCart(db, cartOf({ [a]: 1, [P2]: 1 }));
    expect(lines.map((line) => line.key)).toEqual([P2]);
  });

  it('drops a line whose note text is unusable', async () => {
    for (const bad of ['', '   ', 'x'.repeat(301)]) {
      const a = cartKey(P2, null, [], null, noteDigest('bad'));
      const { lines } = await resolveCart(db, cartOf({ [a]: 1 }, { [a]: bad }));
      expect(lines).toEqual([]);
    }
  });

  it('carries a note alongside variant and extras without disturbing either', async () => {
    const key = cartKey(P, V, [X], null, noteDigest('Gift wrap for this one'));
    const { lines } = await resolveCart(db, cartOf({ [key]: 1 }, { [key]: 'Gift wrap for this one' }));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.note).toBe('Gift wrap for this one');
    expect(lines[0]!.variant?.public_id).toBe(V);
    expect(lines[0]!.extras.map((extra) => extra.public_id)).toEqual([X]);
    // 1200 + 300.
    expect(lines[0]!.unitPriceCents).toBe(1500);
  });

  it('marks a custom-size line that has no measurement, and clears it once sized', async () => {
    // A cart saved before the size field existed: the custom option, no `~size`.
    const unsized = await resolveCart(db, cartOf({ [`${P}:${V}`]: 2 }));
    expect(unsized.lines[0]!.customSizeMissing).toBe(true);
    expect(unsized.lines[0]!.customSize).toBeUndefined();

    // With a measurement on the line there is nothing to fix.
    const sizedKey = cartKey(P, V, [], '16.5cm');
    const sized = await resolveCart(db, cartOf({ [sizedKey]: 2 }));
    expect(sized.lines[0]!.customSizeMissing).toBe(false);
    expect(sized.lines[0]!.customSize).toBe('16.5cm');

    // An ordinary variant never carries that flag, sized or not.
    const plain = await resolveCart(db, cartOf({ [P2]: 1 }));
    expect(plain.lines[0]!.customSizeMissing).toBe(false);
  });

  it('finds the first unsized custom line so checkout can refuse the cart', async () => {
    const unsizedKey = `${P}:${V}`;
    const sizedKey = cartKey(P, V, [], '16.5cm');
    const cart = cartOf({ [sizedKey]: 1, [P2]: 1 }, {});
    expect(firstMissingCustomSize((await resolveCart(db, cart)).lines)).toBeNull();
    const mixed = cartOf({ [sizedKey]: 1, [unsizedKey]: 2, [P2]: 1 });
    const found = firstMissingCustomSize((await resolveCart(db, mixed)).lines);
    expect(found?.key).toBe(unsizedKey);
    expect(found?.customSizeMissing).toBe(true);
  });
});
