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
import { countryOptions, isCountryCode, POSTAL_FORMATS, POSTAL_REQUIRED, REGION_REQUIRED } from '../../shipping/countries';

export { POSTAL_REQUIRED, REGION_REQUIRED };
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

export function addressError(fields: CheckoutFields, needsAddress: boolean, zh = false): string | null {
  const tr = (en: string, cn: string) => (zh ? cn : en);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email) || fields.email.length > 254) {
    return tr('Enter a valid email address.', '请输入有效的电子邮箱。');
  }
  if (parseOrderNote(fields.note) === null) return tr('Keep your order note to 500 characters or fewer.', '订单备注不能超过 500 个字符。');
  if (!needsAddress) return null;
  const { first, last, country, line1, line2, city, state, postal, phone } = fields;
  if (!isCountryCode(country) || !first || !last || !line1 || !city ||
    (REGION_REQUIRED.includes(country) && !state) || (POSTAL_REQUIRED.includes(country) && !postal) ||
    !/^[+\d().\s-]{6,32}$/.test(phone) || phone.replace(/\D/g, '').length < 6 ||
    [first, last, city, state].some((field) => field.length > 60) ||
    [line1, line2].some((field) => field.length > 100) || postal.length > 20) {
    return tr('Complete the required shipping address and phone fields.', '请完整填写必填的配送地址和电话。');
  }
  if (postal && POSTAL_FORMATS[country] && !POSTAL_FORMATS[country].test(postal)) {
    return tr('Enter a valid ZIP or postal code for this destination.', '请输入该目的地有效的邮政编码。');
  }
  return null;
}

export async function loadCheckout(db: Cloudflare.Env['DB'], cookies: AstroCookies, settings?: StoreSettings, zh = false) {
  const cart = readCart(cookies);
  const { lines, subtotalCents } = await resolveCart(db, cart);
  const shipping = shippingFor(settings).config;
  const shipment = shipmentWeightFor(lines);
  const everywhere = hasCatchAllZone(shipping);
  const destinations = new Set(allowedCountries(shipping));
  const countries = countryOptions(zh ? 'zh-CN' : 'en').filter(({ code }) => everywhere || destinations.has(code));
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
  settings?: StoreSettings, zh = false): CheckoutSnapshot | string {
  const tr = (en: string, cn: string) => (zh ? cn : en);
  const { cart, lines, subtotalCents, shipment, optionsFor, unchanged } = checkout;
  if (!(settings?.cartEnabled ?? true)) return tr('Checkout is currently unavailable.', '结账目前不可用。');
  if (!lines.length || !unchanged || lines.length > 20 || firstMissingCustomSize(lines) ||
    lines.some((line) => line.availableStock < line.qty)) {
    return tr('Review your cart. Some items or options are no longer available.', '请检查购物车，部分商品或规格已不可购买。');
  }
  if (settings?.taxEnabled ?? getConfig().tax.enabled) {
    return tr('PayPal is temporarily unavailable for this order. Please choose another payment method.', '此订单暂时无法使用 PayPal 支付，请选择其他支付方式。');
  }
  const problem = addressError(fields, shipment.shippingRequired, zh);
  if (problem) return problem;
  const option = optionsFor(fields.country).find((choice) => choice.label === fields.shipping);
  if (shipment.shippingRequired && !option) return tr('Choose an available delivery method for your destination.', '请选择适用于该目的地的配送方式。');
  const total = subtotalCents + (shipment.shippingRequired ? option!.amountCents : 0);
  if (!Number.isSafeInteger(total) || total <= 0 || getConfig().currency !== 'usd') {
    return tr('PayPal is unavailable for this order amount.', '此订单金额无法使用 PayPal 支付。');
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
