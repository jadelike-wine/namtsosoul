import type { ShippingConfig } from './calculator';
import { EXCLUDED_DELIVERY_COUNTRIES } from './storePolicy';

/**
 * Non-blocking save-time warnings for the shipping admin (audit follow-up).
 * Saving is never refused for these — the merchant may intend the change —
 * but the consequences must be stated where the change is made.
 */

/** Excluded destinations the config would actually serve, including via '*'. */
export function excludedCountriesServed(config: {
  zones: readonly { countries: readonly string[] }[];
}): string[] {
  const served = new Set<string>();
  for (const zone of config.zones) {
    for (const code of EXCLUDED_DELIVERY_COUNTRIES) {
      if (zone.countries.includes(code) || zone.countries.includes('*')) {
        served.add(code);
      }
    }
  }
  return EXCLUDED_DELIVERY_COUNTRIES.filter((code) => served.has(code));
}

function priceSignature(config: Pick<ShippingConfig, 'zones'>): string {
  return JSON.stringify(
    config.zones.map((zone) => ({
      freeOverCents: zone.freeOverCents ?? null,
      rates: zone.rates.map((rate) =>
        rate.pricing.type === 'weight'
          ? rate.pricing.bands.map((band) => band.amountCents)
          : rate.pricing.amountCents,
      ),
    })),
  );
}

/** True when any rate amount or free-shipping threshold differs. */
export function shippingPricesChanged(
  previous: Pick<ShippingConfig, 'zones'>,
  next: Pick<ShippingConfig, 'zones'>,
): boolean {
  return priceSignature(previous) !== priceSignature(next);
}
