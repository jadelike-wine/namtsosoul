import { describe, expect, it } from 'vitest';
import { excludedCountriesServed, shippingPricesChanged } from './warnings';
import { storeShipping } from './storePolicy';

const zone = (countries: string[], amountCents = 1500, freeOverCents: number | null = 15000) => ({
  countries,
  rates: [{ label: 'Standard', pricing: { type: 'flat' as const, amountCents } }],
  freeOverCents,
});

describe('excludedCountriesServed', () => {
  it('store policy config serves none of the excluded six', () => {
    expect(excludedCountriesServed(storeShipping)).toEqual([]);
  });
  it('flags explicitly listed excluded countries', () => {
    expect(excludedCountriesServed({ zones: [zone(['US', 'PH', 'SY'])] })).toEqual(['PH', 'SY']);
  });
  it('flags a rest-of-world catch-all as serving all six', () => {
    expect(excludedCountriesServed({ zones: [zone(['*'])] })).toEqual([
      'PH',
      'ID',
      'CU',
      'IR',
      'SD',
      'SY',
    ]);
  });
});

describe('shippingPricesChanged', () => {
  it('unchanged prices and thresholds report no change', () => {
    expect(shippingPricesChanged({ zones: [zone(['US'])] }, { zones: [zone(['US'])] })).toBe(false);
  });
  it('rate amount change is detected', () => {
    expect(
      shippingPricesChanged({ zones: [zone(['US'])] }, { zones: [zone(['US'], 1800)] }),
    ).toBe(true);
  });
  it('free-shipping threshold change is detected', () => {
    expect(
      shippingPricesChanged({ zones: [zone(['US'])] }, { zones: [zone(['US'], 1500, null)] }),
    ).toBe(true);
  });
});
