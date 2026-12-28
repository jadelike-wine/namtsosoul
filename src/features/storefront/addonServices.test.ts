import { describe, expect, it } from 'vitest';
import {
  addonSubtitle,
  cartHasProduct,
  isAddonServiceSlug,
  isServiceProduct,
  selectAddonServices,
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

describe('selectAddonServices', () => {
  it('orders by the configured slug list, not row order', () => {
    const selected = selectAddonServices([lamps, row()], 'some-bracelet');
    expect(selected.map((service) => service.slug)).toEqual([
      'himalayan-dedication-ritual-for-your-jewelry',
      'butter-lamps-offered-at-jokhang-temple',
    ]);
  });

  it('never offers a service on its own page', () => {
    const selected = selectAddonServices(
      [row(), lamps],
      'himalayan-dedication-ritual-for-your-jewelry',
    );
    expect(selected.map((service) => service.slug)).toEqual([
      'butter-lamps-offered-at-jokhang-temple',
    ]);
  });

  it('drops missing and out-of-stock services', () => {
    expect(selectAddonServices([row({ stock: 0 })], 'some-bracelet')).toEqual([]);
    expect(selectAddonServices([], 'some-bracelet')).toEqual([]);
  });
});

describe('addonSubtitle', () => {
  it('keeps only the first sentence of the short description', () => {
    expect(addonSubtitle(row())).toBe('One blessing covers every item.');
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

describe('isAddonServiceSlug', () => {
  it('recognizes only the two blessing services', () => {
    expect(isAddonServiceSlug('butter-lamps-offered-at-jokhang-temple')).toBe(true);
    expect(isAddonServiceSlug('mountain-crossing-guardian-handwoven-bracelet')).toBe(false);
  });
});

describe('isServiceProduct', () => {
  it('matches the known blessing-service slugs even if shipping is on', () => {
    expect(
      isServiceProduct({ slug: 'butter-lamps-offered-at-jokhang-temple', requires_shipping: 1 }),
    ).toBe(true);
  });

  it('matches anything that does not ship (services and digital goods)', () => {
    expect(isServiceProduct({ slug: 'some-ritual', requires_shipping: 0 })).toBe(true);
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
