import { describe, expect, it } from 'vitest';
import { COUNTRY_CODES } from './countries';
import { allowedCountries, quoteShipping } from './calculator';
import { stripeAllowedCountries, stripeSessionDestination } from '../payments/stripeCountries';
import { validateBuildTimeShipping } from './settings';
import { EXCLUDED_DELIVERY_COUNTRIES, storeShipping } from './storePolicy';

describe('store delivery policy', () => {
  it('offers delivery to every listed country except the six exclusions', () => {
    expect(validateBuildTimeShipping(storeShipping)).toBeNull();
    for (const country of COUNTRY_CODES) {
      const quote = quoteShipping(storeShipping, { country, subtotalCents: 14999, itemWeightGrams: 0 });
      if ((EXCLUDED_DELIVERY_COUNTRIES as readonly string[]).includes(country)) {
        expect(quote.options, country).toEqual([]);
      } else {
        expect(quote.options, country).toEqual([{ label: 'Standard shipping', amountCents: 1500 }]);
      }
    }
  });

  it('offers free shipping from $150 while excluding the same countries', () => {
    expect(quoteShipping(storeShipping, { country: 'US', subtotalCents: 15000, itemWeightGrams: 0 }).options[0].amountCents).toBe(0);
    expect(quoteShipping(storeShipping, { country: 'PH', subtotalCents: 15000, itemWeightGrams: 0 }).options).toEqual([]);
  });

  it('excludes the six destinations from card selection and rejects crafted selections', () => {
    const configured = allowedCountries(storeShipping);
    const selectable = stripeAllowedCountries(configured, false);
    for (const country of EXCLUDED_DELIVERY_COUNTRIES) {
      expect(selectable).not.toContain(country);
      expect(stripeSessionDestination(country, configured, false)).toBeNull();
    }
    expect(stripeSessionDestination('US', configured, false)).toEqual(['US']);
    // Stripe itself cannot collect addresses for every otherwise eligible country.
    expect(configured).toContain('KP');
    expect(stripeSessionDestination('KP', configured, false)).toBeNull();
  });
});
