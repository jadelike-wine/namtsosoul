/**
 * Supported carriers for fulfillment tracking, and the public tracking URL for
 * a carrier + number.
 *
 * DHL is TWO products, not one, and they are booked differently and carry
 * different numbers: DHL Express issues a 10-digit AWB, while DHL eCommerce
 * issues its own parcel number. Both resolve on DHL's own universal tracking
 * entry (`tracking-id=`), which is why they share one URL — but they stay
 * separate codes because the merchant books them in different portals and the
 * admin has to record which one is expected at the door.
 */

/** Carriers a merchant can pick when marking an order shipped, in menu order. */
export const CARRIERS = [
  { code: 'dhl_express', name: 'DHL Express' },
  { code: 'dhl_ecommerce', name: 'DHL eCommerce' },
  { code: 'usps', name: 'USPS' },
  { code: 'ups', name: 'UPS' },
  { code: 'fedex', name: 'FedEx' },
  { code: 'other', name: 'Other' },
] as const;

/**
 * Orders fulfilled before the DHL split stored the bare code `dhl`. Those rows
 * keep resolving (to Express, the product that existed then) instead of showing
 * a dead carrier and no link.
 */
const LEGACY_CARRIER_CODES: Record<string, string> = { dhl: 'dhl_express' };

function normalizeCarrier(code: string | null): string | null {
  if (!code) return null;
  return LEGACY_CARRIER_CODES[code] ?? code;
}

export function carrierName(code: string | null): string {
  const normalized = normalizeCarrier(code);
  if (!normalized) return '—';
  return CARRIERS.find((c) => c.code === normalized)?.name ?? normalized;
}

/** Public tracking URL for a carrier + number, or null when not linkable. */
export function trackingUrl(carrier: string | null, number: string | null): string | null {
  const normalized = normalizeCarrier(carrier);
  if (!normalized || !number) return null;
  const n = encodeURIComponent(number.trim());
  if (!n) return null;
  switch (normalized) {
    case 'dhl_express':
    case 'dhl_ecommerce':
      // DHL's own resolver: accepts an Express AWB and an eCommerce parcel
      // number alike, and redirects to the right country portal itself. That is
      // what makes one URL correct for both products.
      return `https://www.dhl.com/global-en/home/tracking.html?tracking-id=${n}`;
    case 'usps':
      return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`;
    case 'ups':
      return `https://www.ups.com/track?tracknum=${n}`;
    case 'fedex':
      return `https://www.fedex.com/fedextrack/?trknbr=${n}`;
    default:
      return null; // 'other' / unknown — show the number without a link
  }
}
