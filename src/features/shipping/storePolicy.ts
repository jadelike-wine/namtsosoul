import { COUNTRY_CODES } from './countries';
import type { ShippingConfig } from './calculator';

export const EXCLUDED_DELIVERY_COUNTRIES = ['PH', 'ID', 'CU', 'IR', 'SD', 'SY'] as const;
const allowed = COUNTRY_CODES.filter((code) => !(EXCLUDED_DELIVERY_COUNTRIES as readonly string[]).includes(code));

// The admin validator permits up to 100 destinations per zone. Keep equivalent
// zones explicit so unsupported destinations cannot fall through a catch-all.
export const storeShipping: ShippingConfig = {
  enabled: true,
  zones: Array.from({ length: Math.ceil(allowed.length / 100) }, (_, index) => ({
    name: `International ${index + 1}`,
    countries: allowed.slice(index * 100, (index + 1) * 100),
    rates: [{ label: 'Standard shipping', pricing: { type: 'flat' as const, amountCents: 1500 } }],
    freeOverCents: 15000,
  })),
};
