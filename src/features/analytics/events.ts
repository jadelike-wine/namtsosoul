/**
 * GA4 ecommerce event payloads for the public pages Analytics.astro loads
 * on (home, catalog, product, category, content). Cart, checkout and the
 * token order page stay tag-free by design, so the funnel this store can
 * honestly report ends at add_to_cart / buy-now begin_checkout — there is
 * no purchase event, and inventing one from a page Google never loads on
 * would only fake the numbers.
 *
 * Everything here is presentation data the shopper already sees (public
 * product id, name, displayed price). Item notes, custom sizes, emails and
 * order tokens never enter a payload.
 */

export interface AnalyticsItem {
  item_id: string;
  item_name: string;
  /** Major units (dollars, not cents), as GA4 expects. */
  price: number;
  quantity?: number;
  item_variant?: string;
}

export interface AnalyticsEventPayload {
  currency: string;
  value: number;
  items: AnalyticsItem[];
}

const roundTo = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

/**
 * One GA4 item, or null when the input cannot be reported honestly
 * (missing id/name, negative or non-finite price). Names are truncated to
 * GA4's 100-character item_name limit rather than dropped.
 */
export function analyticsItem(input: {
  id: string;
  name: string;
  priceMajor: number;
  decimals?: number;
  quantity?: number;
  variant?: string | null;
}): AnalyticsItem | null {
  const id = input.id.trim();
  const name = input.name.trim();
  if (!id || !name) return null;
  if (!Number.isFinite(input.priceMajor) || input.priceMajor < 0) return null;
  const decimals = Math.min(3, Math.max(0, Math.trunc(input.decimals ?? 2)));
  const item: AnalyticsItem = {
    item_id: id.slice(0, 64),
    item_name: name.slice(0, 100),
    price: roundTo(input.priceMajor, decimals),
  };
  if (input.quantity !== undefined) {
    const quantity = Math.trunc(input.quantity);
    if (Number.isFinite(quantity) && quantity >= 1) {
      item.quantity = Math.min(99, quantity);
    }
  }
  const variant = input.variant?.trim();
  if (variant) item.item_variant = variant.slice(0, 100);
  return item;
}

/**
 * The shared currency/value/items envelope. `value` is derived from the
 * items so the headline number can never disagree with its lines; an
 * unusable currency code or an empty item list yields null (send nothing)
 * instead of a half-formed event GA would silently discard.
 */
export function analyticsEventPayload(
  currency: string,
  items: AnalyticsItem[],
  decimals = 2,
): AnalyticsEventPayload | null {
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code) || items.length === 0) return null;
  const places = Math.min(3, Math.max(0, Math.trunc(decimals)));
  const value = items.reduce((sum, item) => sum + item.price * (item.quantity ?? 1), 0);
  return { currency: code, value: roundTo(value, places), items };
}
