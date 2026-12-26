import type { AstroCookies } from 'astro';
import { getConfig } from '../../../config';
import { cartCookieValue, firstMissingCustomSize, readCart, resolveCart } from '../../cart/cart';
import { parseCartKey } from '../../cart/key';
import { parseOrderNote } from '../../orders/checkoutNote';
import type { ShippingAddress } from '../../orders/db';
import { reservationItems } from '../../orders/reservationItems';
import type { ReservationItem } from '../../orders/reservations';
import type { StoreSettings } from '../../settings/db';
import { allowedCountries, hasCatchAllZone, quoteShipping } from '../../shipping/calculator';
import { countryOptions, isCountryCode } from '../../shipping/countries';
import { shippingFor } from '../../shipping/effective';
import { shipmentWeightFor } from '../../shipping/lines';
import { checkoutOptionIds } from '../../products/options';

export const SESSION_COOKIE = 'paypal_checkout';
export const sessionId = (cookies: AstroCookies): string | null => {
  const id = cookies.get(SESSION_COOKIE)?.value;
  return id && /^[a-f0-9-]{36}$/.test(id) ? id : null;
};

export function setCheckoutSession(cookies: AstroCookies, secure: boolean) {
  cookies.set(SESSION_COOKIE, crypto.randomUUID(), {
    path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge: 60 * 60 * 24 * 30,
  });
}

// Explicit rules for major destinations. Other destinations can provide a
// region or postal code where their local address format uses those fields.
export const REGION_REQUIRED = ['US', 'CA', 'AU', 'CN', 'JP', 'IN', 'BR', 'MX', 'IT'];
export const POSTAL_REQUIRED = [
  'US', 'CA', 'AU', 'CN', 'JP', 'IN', 'BR', 'MX', 'GB', 'DE', 'FR', 'IT', 'ES',
  'PT', 'NL', 'BE', 'CH', 'AT', 'NZ', 'KR', 'SG', 'TW', 'RU', 'PL', 'SE', 'NO', 'DK', 'FI',
];
const POSTAL_FORMATS: Record<string, RegExp> = {
  US: /^\d{5}(-\d{4})?$/,
  CA: /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/i,
  AU: /^\d{4}$/,
  JP: /^\d{3}-?\d{4}$/,
};

export interface CheckoutFields {
  email: string;
  first: string;
  last: string;
  country: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  postal: string;
  phone: string;
  shipping: string;
  note: string;
}

export function readFields(form: FormData): CheckoutFields {
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value.trim() : '';
  };
  return {
    email: field('email'), first: field('first'), last: field('last'),
    country: field('country').toUpperCase(), line1: field('line1'), line2: field('line2'),
    city: field('city'), state: field('state'), postal: field('postal'),
    phone: field('phone'), shipping: field('shipping'), note: field('note'),
  };
}

export function addressError(fields: CheckoutFields, needsAddress: boolean): string | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email) || fields.email.length > 254) {
    return 'Enter a valid email address.';
  }
  if (parseOrderNote(fields.note) === null) return 'Keep your order note to 500 characters or fewer.';
  if (!needsAddress) return null;
  const { first, last, country, line1, line2, city, state, postal, phone } = fields;
  if (!isCountryCode(country) || !first || !last || !line1 || !city ||
    (REGION_REQUIRED.includes(country) && !state) || (POSTAL_REQUIRED.includes(country) && !postal) ||
    !/^[+\d().\s-]{6,32}$/.test(phone) || phone.replace(/\D/g, '').length < 6 ||
    [first, last, city, state].some((field) => field.length > 60) ||
    [line1, line2].some((field) => field.length > 100) || postal.length > 20) {
    return 'Complete the required shipping address and phone fields.';
  }
  if (postal && POSTAL_FORMATS[country] && !POSTAL_FORMATS[country].test(postal)) {
    return 'Enter a valid ZIP or postal code for this destination.';
  }
  return null;
}

export async function loadCheckout(db: Cloudflare.Env['DB'], cookies: AstroCookies, settings?: StoreSettings) {
  const cart = readCart(cookies);
  const { lines, subtotalCents } = await resolveCart(db, cart);
  const shipping = shippingFor(settings).config;
  const shipment = shipmentWeightFor(lines);
  const everywhere = hasCatchAllZone(shipping);
  const destinations = new Set(allowedCountries(shipping));
  const countries = countryOptions('en').filter(({ code }) => everywhere || destinations.has(code));
  const optionsFor = (country: string) => shipping.enabled
    ? quoteShipping(shipping, {
        subtotalCents, country, itemWeightGrams: shipment.itemWeightGrams,
        missingWeight: shipment.missingWeight,
      }).options.filter((option) => !option.pickup)
    : [];
  const unchanged = lines.length === Object.keys(cart.items).length && lines.every(
    (line) => parseCartKey(line.key)?.extraPublicIds.length === line.extras.length,
  );
  return { cart, lines, subtotalCents, shipment, countries, optionsFor, unchanged };
}

export interface CheckoutSnapshot {
  fields: CheckoutFields;
  address: ShippingAddress | null;
  cart: string;
  subtotal: number;
  shipping: number;
  weight: number | null;
  items: ReservationItem[];
}

export function snapshotCheckout(checkout: Awaited<ReturnType<typeof loadCheckout>>, fields: CheckoutFields,
  settings?: StoreSettings): CheckoutSnapshot | string {
  const { cart, lines, subtotalCents, shipment, optionsFor, unchanged } = checkout;
  if (!(settings?.cartEnabled ?? true)) return 'Checkout is currently unavailable.';
  if (!lines.length || !unchanged || lines.length > 20 || firstMissingCustomSize(lines) ||
    lines.some((line) => line.availableStock < line.qty)) {
    return 'Review your cart. Some items or options are no longer available.';
  }
  if (settings?.taxEnabled ?? getConfig().tax.enabled) {
    return 'PayPal is temporarily unavailable for this order. Please choose another payment method.';
  }
  const problem = addressError(fields, shipment.shippingRequired);
  if (problem) return problem;
  const option = optionsFor(fields.country).find((choice) => choice.label === fields.shipping);
  if (shipment.shippingRequired && !option) return 'Choose an available delivery method for your destination.';
  const total = subtotalCents + (shipment.shippingRequired ? option!.amountCents : 0);
  if (!Number.isSafeInteger(total) || total <= 0 || getConfig().currency !== 'usd') {
    return 'PayPal is unavailable for this order amount.';
  }
  return {
    fields,
    address: shipment.shippingRequired ? {
      name: `${fields.first} ${fields.last}`, line1: fields.line1, line2: fields.line2 || null,
      city: fields.city, state: fields.state || null, postal: fields.postal || null, country: fields.country,
    } : null,
    cart: cartCookieValue(cart), subtotal: subtotalCents,
    shipping: shipment.shippingRequired ? option!.amountCents : 0,
    weight: shipment.shippingRequired ? quoteShipping(shippingFor(settings).config, {
      subtotalCents, country: fields.country, itemWeightGrams: shipment.itemWeightGrams,
      missingWeight: shipment.missingWeight,
    }).shipmentWeightGrams : null,
    items: reservationItems(lines.map((line) => ({
      ...line,
      name: [line.product.name, line.style?.label, line.variant?.label, line.customSize, ...line.extras.map((extra) => extra.label)]
        .filter(Boolean).join(' — '),
      ...checkoutOptionIds(line.style, line.variant),
    }))),
  };
}
