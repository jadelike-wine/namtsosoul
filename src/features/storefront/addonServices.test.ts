import { describe, expect, it } from 'vitest';
import {
  addonBarCopy,
  addonSubtitle,
  cartHasProduct,
  isAddonServiceSlug,
  isServiceProduct,
  selectAddonServices,
  withoutProductLines,
  type AddonServiceRow,
} from './addonServices';

const row = (overrides: Partial<AddonServiceRow> = {}): AddonServiceRow => ({
  slug: 'himalayan-dedication-ritual-for-your-jewelry',
  name: 'Himalayan Dedication Ritual for Your Jewelry',
  name_zh: null,
  short_description: 'One blessing covers every item. More detail follows.',
  description: null,
  price_cents: 3800,
  image_key: 'media/ritual.jpg',
  stock: 10,
  public_id: 'prod_aaaaaaaaaa',
  ...overrides,
});

const lamps = row({
  slug: 'butter-lamps-offered-at-jokhang-temple',
  name: 'Butter Lamps Offered at Jokhang Temple',
  short_description: 'One hundred lamps lit in Lhasa.',
  price_cents: 6000,
  public_id: 'prod_bbbbbbbbbb',
});

const flags = row({
  slug: 'sacred-winds-of-tibet-prayer-flag-offering',
  name: 'Sacred Winds of Tibet – Prayer Flag Offering',
  short_description: null,
  description: null,
  price_cents: 18900,
  public_id: 'prod_cccccccccc',
});

describe('selectAddonServices', () => {
  it('orders by the configured slug list, not row order', () => {
    const selected = selectAddonServices([flags, lamps, row()], 'some-bracelet');
    expect(selected.map((service) => service.slug)).toEqual([
      'himalayan-dedication-ritual-for-your-jewelry',
      'butter-lamps-offered-at-jokhang-temple',
      'sacred-winds-of-tibet-prayer-flag-offering',
    ]);
  });

  it('never offers a service on its own page', () => {
    const selected = selectAddonServices(
      [row(), lamps, flags],
      'sacred-winds-of-tibet-prayer-flag-offering',
    );
    expect(selected.map((service) => service.slug)).toEqual([
      'himalayan-dedication-ritual-for-your-jewelry',
      'butter-lamps-offered-at-jokhang-temple',
    ]);
  });

  it('drops missing and out-of-stock services', () => {
    expect(selectAddonServices([row({ stock: 0 })], 'some-bracelet')).toEqual([]);
    expect(selectAddonServices([], 'some-bracelet')).toEqual([]);
    // Prayer flags not yet listed: the other two still render, no broken entry.
    expect(
      selectAddonServices([row(), lamps], 'some-bracelet').map((service) => service.slug),
    ).toEqual([
      'himalayan-dedication-ritual-for-your-jewelry',
      'butter-lamps-offered-at-jokhang-temple',
    ]);
  });
});

describe('addonBarCopy', () => {
  it('gives the three short card copies in English', () => {
    expect(addonBarCopy('himalayan-dedication-ritual-for-your-jewelry', 'en')).toEqual({
      name: 'Jewelry Blessing Ritual',
      subtitle: 'For your jewelry',
    });
    expect(addonBarCopy('butter-lamps-offered-at-jokhang-temple', 'en')).toEqual({
      name: 'Butter Lamp Offering',
      subtitle: 'Ritual in Tibet',
    });
    expect(addonBarCopy('sacred-winds-of-tibet-prayer-flag-offering', 'en')).toEqual({
      name: 'Prayer Flag Offering',
      subtitle: 'Ritual in Tibet',
    });
  });

  it('gives Chinese card copy for zh-CN and nothing for unknown slugs', () => {
    expect(addonBarCopy('butter-lamps-offered-at-jokhang-temple', 'zh-CN')).toEqual({
      name: '酥油灯供奉',
      subtitle: '在西藏举行的仪式',
    });
    expect(addonBarCopy('some-bracelet', 'en')).toBeUndefined();
  });
});

describe('addonSubtitle', () => {
  it('keeps only the first sentence of the short description', () => {
    expect(addonSubtitle(row())).toBe('One blessing covers every item.');
  });

  it('uses the prayer-flag fallback copy until authored copy exists', () => {
    expect(addonSubtitle(flags)).toBe(
      'Leave your name and blessing message, and traditional prayer flags will be hung for you at a sacred site in Tibet.',
    );
    expect(addonSubtitle({ ...flags, short_description: 'Authored copy wins.' })).toBe(
      'Authored copy wins.',
    );
  });

  it('falls back to the description and strips Markdown marks', () => {
    expect(
      addonSubtitle(row({ short_description: null, description: '**Lit** by hand.\n\nMore.' })),
    ).toBe('Lit by hand.');
  });
});

describe('cartHasProduct', () => {
  it('matches a plain line and a noted line for the same product', () => {
    expect(cartHasProduct({ prod_aaaaaaaaaa: 1 }, 'prod_aaaaaaaaaa')).toBe(true);
    expect(cartHasProduct({ 'prod_aaaaaaaaaa@abcdefghjkmnpq': 1 }, 'prod_aaaaaaaaaa')).toBe(true);
    expect(cartHasProduct({ prod_cccccccccc: 2 }, 'prod_aaaaaaaaaa')).toBe(false);
    expect(cartHasProduct({}, 'prod_aaaaaaaaaa')).toBe(false);
  });
});

describe('withoutProductLines', () => {
  it('drops plain and noted lines for the product, keeping others and their notes', () => {
    const items = {
      prod_aaaaaaaaaa: 1,
      'prod_aaaaaaaaaa@abcdefghjkmnpq': 1,
      'prod_cccccccccc@abcdefghjkmnpq': 2,
    };
    const notes = {
      'prod_aaaaaaaaaa@abcdefghjkmnpq': 'for mother',
      'prod_cccccccccc@abcdefghjkmnpq': 'keep me',
    };
    const next = withoutProductLines(items, notes, 'prod_aaaaaaaaaa');
    expect(next.items).toEqual({ 'prod_cccccccccc@abcdefghjkmnpq': 2 });
    expect(next.notes).toEqual({ 'prod_cccccccccc@abcdefghjkmnpq': 'keep me' });
    // The caller's cart is untouched.
    expect(items.prod_aaaaaaaaaa).toBe(1);
  });

  it('is a no-op copy when the product is not in the cart', () => {
    const next = withoutProductLines({ prod_cccccccccc: 1 }, {}, 'prod_aaaaaaaaaa');
    expect(next.items).toEqual({ prod_cccccccccc: 1 });
    expect(next.notes).toEqual({});
  });
});

describe('isAddonServiceSlug', () => {
  it('recognizes only the three blessing services', () => {
    expect(isAddonServiceSlug('butter-lamps-offered-at-jokhang-temple')).toBe(true);
    expect(isAddonServiceSlug('sacred-winds-of-tibet-prayer-flag-offering')).toBe(true);
    expect(isAddonServiceSlug('mountain-crossing-guardian-handwoven-bracelet')).toBe(false);
  });
});

describe('isServiceProduct', () => {
  it('matches the known blessing-service slugs even if shipping is on', () => {
    expect(
      isServiceProduct({ slug: 'butter-lamps-offered-at-jokhang-temple', requires_shipping: 1 }),
    ).toBe(true);
  });

  it('matches the service/digital tags (Shopify-style type tag)', () => {
    expect(isServiceProduct({ slug: 'some-ritual', tags: 'service' })).toBe(true);
    expect(isServiceProduct({ slug: 'wallpaper-pack', tags: 'Art, Digital' })).toBe(true);
    expect(isServiceProduct({ slug: 'some-ritual', tags: 'services' })).toBe(false);
  });

  it('no longer borrows the shipping flag', () => {
    expect(isServiceProduct({ slug: 'some-bracelet', requires_shipping: 0 })).toBe(false);
  });

  it('leaves ordinary physical products alone', () => {
    expect(
      isServiceProduct({
        slug: 'mountain-crossing-guardian-handwoven-bracelet',
        requires_shipping: 1,
      }),
    ).toBe(false);
  });
});
