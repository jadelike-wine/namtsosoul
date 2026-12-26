import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getProductByPublicId, getProductBySlug, type Product } from '../../features/products/db';
import {
  listProductOptions,
  getExtrasByPublicIds,
  type ProductVariant,
  type ProductExtra,
} from '../../features/products/variants';
import { parsePublicId } from '../../features/ids/publicId.ts';
import { checkoutOptionIds, productSelectionHref, selectProductOptions } from '../../features/products/options';
import { styleImages } from '../../features/products/styles';
import {
  claimOrderIdentity,
  deleteGuestAccessIfUnsettled,
} from '../../features/orders/guestAccess.ts';
import { lineUnitPriceCents } from '../../features/cart/key';
import { productImageUrl } from '../../features/products/image';
import {
  CART_QTY_MAX,
  parseAddQuantity,
  readCart,
  resolveCart,
  firstMissingCustomSize,
} from '../../features/cart/cart';
import { stashExpressNote } from '../../features/cart/expressNote.ts';
import { MAX_ITEM_NOTE_LENGTH, parseItemNote } from '../../features/orders/itemNote.ts';
import {
  getPaymentProvider,
  enabledMethods,
  defaultMethod,
  isMethodAvailable,
  type PaymentMethod,
  STRIPE_CHECKOUT_TTL_SECONDS,
  OPENNODE_CHECKOUT_TTL_SECONDS,
  RESERVATION_EXPIRY_GRACE_SECONDS,
  DEMO_CHECKOUT_TTL_SECONDS,
} from '../../features/payments';
import { getStoreSettings } from '../../features/settings/db';
import { createConfigRatesCalculator } from '../../features/shipping/calculator';
import { shippingFor } from '../../features/shipping/effective';
import { shipmentWeightFor } from '../../features/shipping/lines';
import { stripeAllowedCountries, stripeSessionDestination } from '../../features/payments/stripeCountries.ts';
import { getConfig } from '../../config';
import {
  reserveInventory,
  releaseInventoryReservation,
} from '../../features/orders/reservations';
import { reservationItems, compactItemsJson, type LineDraft } from '../../features/orders/reservationItems.ts';
import { purgeStockProductCache } from '../../features/cache/purge';
import { mintLightningOrder } from '../../features/payments/lightning-provider';
import { getLightningBackend } from '../../features/payments/lightning';
import { localeFromCookie, localized } from '../../features/i18n/locale';
import { parseOrderNote, saveCheckoutNote } from '../../features/orders/checkoutNote';
import { availableStock as stockForOption } from '../../features/products/stock';
import { isCustomSizeVariant, parseCustomSizeField } from '../../features/products/braceletSize';

export const prerender = false;

interface ShipTo {
  email: string;
  name: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string | null;
  postal: string;
  country: string;
}

/** Validate an agent-supplied `ship_to` object; null if incomplete/invalid. */
function parseShipTo(raw: unknown): ShipTo | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string).trim() : '');
  const email = s('email');
  const name = s('name');
  const line1 = s('line1');
  const city = s('city');
  const postal = s('postal');
  const country = s('country').toUpperCase();
  if (!/.+@.+\..+/.test(email) || !name || !line1 || !city || !postal || country.length !== 2) {
    return null;
  }
  return { email, name, line1, line2: s('line2') || null, city, state: s('state') || null, postal, country };
}

const MAX_CHECKOUT_LINES = 50;
const MAX_JSON_BYTES = 64 * 1024;

function reservationTtlSeconds(method: PaymentMethod): number {
  if (method === 'demo') return DEMO_CHECKOUT_TTL_SECONDS;
  if (method === 'lightning') {
    return (
      getConfig().payments.lightning.invoiceExpiryMinutes * 60 +
      RESERVATION_EXPIRY_GRACE_SECONDS
    );
  }
  const providerTtl =
    method === 'opennode' ? OPENNODE_CHECKOUT_TTL_SECONDS : STRIPE_CHECKOUT_TTL_SECONDS;
  return providerTtl + RESERVATION_EXPIRY_GRACE_SECONDS;
}

// Open CORS so browser-based agents/tools can POST cross-origin.
const CHECKOUT_CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
};
const cjson = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CHECKOUT_CORS },
  });

export const OPTIONS: APIRoute = () => new Response(null, { status: 204, headers: CHECKOUT_CORS });

// GET /api/checkout — discovery: which payment methods this store offers, so an
// agent can choose one to pass as { method } below.
export const GET: APIRoute = async () => {
  const settings = await getStoreSettings(env.DB);
  const methods = enabledMethods(settings);
  return cjson({ available_methods: methods, default: methods[0] });
};

// Creates a checkout session for either a single "Buy now" product (when
// product_id is posted) or the whole cart. Pricing + stock come from D1.
// JSON Content-Type → the programmatic (agent) path: returns { checkout_url }
// instead of a redirect. Form posts keep the existing browser flow below.
export const POST: APIRoute = async ({ request, cookies, url, redirect }) => {
  if ((request.headers.get('content-type') ?? '').includes('application/json')) {
    return handleJsonCheckout(request, url);
  }

  const form = await request.formData();
  const origin = url.origin;
  // Every message below reaches the shopper through a redirect, so it is composed
  // here rather than in a template — pick the language now, the same request.
  const tr = (en: string, zh: string) => localized(localeFromCookie(cookies.get('locale')?.value), en, zh);

  let lines: LineDraft[] = [];
  let cancelUrl = `${origin}/`;
  // Where to send the shopper if a stock check fails (cart, or the product).
  let errorPath = '/cart';

  // Forms submit prefixed public IDs only; numeric row IDs are never accepted.
  const productIdRaw = form.get('product_id');
  const productPublicId = parsePublicId(productIdRaw, 'product');
  if (productIdRaw != null && String(productIdRaw).trim() !== '' && !productPublicId) {
    return new Response(tr('Invalid product id (expected a prod_… public ID).', '商品 ID 无效（需要 prod_… 格式的公开 ID）。'), { status: 400 });
  }
  if (productPublicId) {
    const product = await getProductByPublicId(env.DB, productPublicId);
    if (!product || !product.active) {
      return new Response(tr('Product unavailable', '商品不可用'), { status: 404 });
    }
    // Express "Buy now" — resolve variant + extras right here so it checks out
    // WITHOUT the cart (works even when the cart is switched off).
    const selection = selectProductOptions(await listProductOptions(env.DB, product.id),
      form.get('style_id'), form.get('variant_id'));
    if ('error' in selection) {
      const label = product.variant_label || (form.get('style_id') ? 'size' : 'option');
      const message = selection.error === 'style' ? tr('Please choose an available Style.', '请选择可购买的款式。')
        : tr(`Please choose a ${label}.`, `请选择${label}。`);
      return redirect(productSelectionHref(product.slug!, form.get('style_id'), form.get('variant_id'), message), 303);
    }
    const { style, variant, stockOption } = selection;
    const extraPublicIds = form
      .getAll('extra')
      .map((v) => parsePublicId(v, 'extra'))
      .filter((v): v is string => v !== null);
    const extras = extraPublicIds.length
      ? await getExtrasByPublicIds(env.DB, product.id, extraPublicIds)
      : [];
    // The quantity and the item note set on the product page. Absent → 1 and no
    // note (an older Buy-now form); anything else is validated exactly as the
    // cart validates it, because this is the last stop before stock is held.
    const buyNowQty = parseAddQuantity(form.get('qty'));
    if (buyNowQty === null) {
      return new Response(
        tr(`Please enter a quantity from 1 to ${CART_QTY_MAX}.`, `请输入 1 到 ${CART_QTY_MAX} 之间的数量。`),
        { status: 400 },
      );
    }
    const buyNowNote = parseItemNote(form.get('item_note'));
    if (buyNowNote === null) {
      return new Response(
        tr(
          `Please keep the note to ${MAX_ITEM_NOTE_LENGTH} characters or fewer.`,
          `商品备注不能超过 ${MAX_ITEM_NOTE_LENGTH} 个字符。`,
        ),
        { status: 400 },
      );
    }
    // The explicit wrist-size field. A custom-size line without it is refused
    // here (the checkout page is the last stop before stock is held) rather than
    // shipping a "Customize" piece with no measurement.
    const buyNowSize = isCustomSizeVariant(variant)
      ? parseCustomSizeField(form.get('custom_size'), form.get('custom_size_unit'))
      : null;
    if (isCustomSizeVariant(variant) && !buyNowSize) {
      return new Response(
        tr(
          'Please enter your wrist size (1–100 cm, or the same in inches).',
          '请填写手围尺寸（1–100 厘米，或等值英寸）。',
        ),
        { status: 400 },
      );
    }
    lines = [
      {
        product,
        qty: buyNowQty,
        name:
          product.name +
          (style ? ` — ${style.label}` : '') +
          (variant ? ` — ${variant.label}` : '') +
          (buyNowSize ? ` (${buyNowSize})` : '') +
          (extras.length ? ` (${extras.map((e) => e.label).join(', ')})` : ''),
        unitPriceCents: lineUnitPriceCents(product.price_cents, stockOption, extras),
        availableStock: stockForOption(product, stockOption),
        ...checkoutOptionIds(style, variant),
        style,
        variant,
        imageKey: style ? (await styleImages(env.DB, [style.id]))[0]?.image_key ?? null : product.image_key,
        ...(buyNowSize ? { customSize: buyNowSize } : {}),
        ...(buyNowNote ? { note: buyNowNote } : {}),
      },
    ];
    cancelUrl = `${origin}/products/${product.slug}?canceled=1`;
    errorPath = `/products/${product.slug}`;
  } else {
    const { lines: cartLines, unavailableStyleLines } = await resolveCart(env.DB, readCart(cookies));
    if (unavailableStyleLines.length) return redirect('/cart', 303);
    // A cart saved before the size field existed can hold a custom-size line
    // with no measurement. It is never sold as an ordinary item: block the
    // checkout and send the shopper to remove that line and re-add it with a
    // size on the product page.
    const unsized = firstMissingCustomSize(cartLines);
    if (unsized) {
      return redirect(
        `/cart?error=${encodeURIComponent(
          tr(
            `${unsized.product.name} — ${unsized.variant?.label ?? 'custom size'} has no wrist size. Remove that line, then add it again from the product page with your size.`,
            `${unsized.product.name} — ${unsized.variant?.label ?? '定制尺寸'} 缺少手围尺寸。请删除该商品行，返回商品页填写尺寸后重新添加。`,
          ),
        )}`,
        303,
      );
    }
    lines = cartLines.map((l) => ({
      product: l.product,
      qty: l.qty,
      // Compose a descriptive name: "Tee — Large (Gift wrap)".
      name:
        l.product.name +
        (l.style ? ` — ${l.style.label}` : '') +
        (l.variant ? ` — ${l.variant.label}` : '') +
        (l.customSize ? ` (${l.customSize})` : '') +
        (l.extras.length ? ` (${l.extras.map((e) => e.label).join(', ')})` : ''),
      unitPriceCents: l.unitPriceCents,
      availableStock: l.availableStock,
      ...checkoutOptionIds(l.style, l.variant),
      style: l.style,
      variant: l.variant,
      imageKey: l.imageKey,
      ...(l.note ? { note: l.note } : {}),
    }));
    cancelUrl = `${origin}/cart?canceled=1`;
  }

  if (lines.length === 0) return redirect('/cart', 303);
  // Order-level note: optional, and never a stand-in for a wrist size.
  const orderNote = parseOrderNote(form.get('order_note'));
  if (orderNote === null) {
    return new Response(
      tr(
        'The order note must be 500 characters or fewer.',
        '订单备注不能超过 500 个字符。',
      ),
      { status: 400 },
    );
  }

  // Don't oversell — check the variant's stock (or the product's), not the base.
  const short = lines.find((l) => l.availableStock < l.qty);
  if (short) {
    const msg =
      short.availableStock <= 0
        ? tr(`${short.name} is sold out.`, `${short.name} 已售罄。`)
        : tr(
            `Only ${short.availableStock} of ${short.name} left — please adjust your cart.`,
            `${short.name} 仅剩 ${short.availableStock} 件，请调整购物车。`,
          );
    return redirect(`${errorPath}?error=${encodeURIComponent(msg)}`, 303);
  }

  // The buyer picks a rail on the cart page (method buttons). An explicitly-chosen
  // real rail that isn't configured → setup instructions (the cart links there too,
  // this guards a crafted POST). Otherwise resolve to a usable method (demo always).
  const requestedRaw = String(form.get('method') ?? '').trim();
  const requested = requestedRaw as PaymentMethod;
  const settings = await getStoreSettings(env.DB);
  if (
    requestedRaw &&
    requestedRaw !== 'demo' &&
    (['stripe', 'lightning', 'opennode'] as string[]).includes(requestedRaw) &&
    !isMethodAvailable(requested, settings)
  ) {
    return redirect(`/payment-setup?method=${encodeURIComponent(requestedRaw)}`, 303);
  }
  const available = enabledMethods(settings);
  // No method enabled → no checkout. Bounce back to the cart (which says so).
  if (available.length === 0) return redirect('/cart', 303);
  // Cart checkout passes an explicit method (the picker buttons). Express buy-now
  // passes none → use the store's default (available[0] — the default rail first).
  const selected: PaymentMethod =
    (available.includes(requested) ? requested : available[0]) ?? defaultMethod(settings);

  const cfg = getConfig();

  // Lightning + shipping enabled: we must collect the address before we can total
  // the order (zone-accurate shipping), so route to the own-checkout page. Carry the
  // buy-now product + variant/extras so it prices the same line. Stripe & OpenNode
  // collect/handle shipping on their own hosted page, so they continue below.
  const effectiveShipping = shippingFor(settings).config;
  // Digital-only baskets never collect an address or pay for delivery, whatever
  // the store's shipping setting says.
  const shipment = shipmentWeightFor(lines);
  const shippingApplies = effectiveShipping.enabled && shipment.shippingRequired;

  // Rails that cannot collect a destination on their own hosted page go through the
  // in-app step first: Lightning has no hosted page, OpenNode's ignores addresses,
  // and Demo has none. Without this, OpenNode charged no shipping at all and Demo
  // billed whichever rate sorted first — both silently wrong once a merchant can
  // edit rates. Stripe collects the address itself and continues below.
  const IN_APP_SHIPPING_RAILS = ['lightning', 'opennode', 'demo'];
  if (IN_APP_SHIPPING_RAILS.includes(selected) && shippingApplies) {
    if (orderNote) return new Response(tr('Please return to checkout to enter your order note.', '请返回结账页面填写订单备注。'), { status: 400 });
    const params = new URLSearchParams({ method: selected });
    if (productPublicId) {
      params.set('product_id', productPublicId);
      const vid = parsePublicId(form.get('variant_id'), 'variant');
      if (vid) params.set('variant_id', vid);
      const sid = parsePublicId(form.get('style_id'), 'variant');
      if (sid) params.set('style_id', sid);
      for (const ex of form.getAll('extra')) {
        const xid = parsePublicId(ex, 'extra');
        if (xid) params.append('extra', xid);
      }
      // The quantity may sit in a URL; the item note may not (logs, history,
      // Referer). It crosses this redirect in the short-lived stash cookie, bound
      // to the nonce that does go in the query.
      params.set('qty', String(lines[0]!.qty));
      if (lines[0]!.customSize) params.set('size', lines[0]!.customSize);
      params.set('n', stashExpressNote(cookies, lines[0]!.note ?? '', url.protocol === 'https:'));
    }
    return redirect(`/checkout?${params}`, 303);
  }

  const provider = await getPaymentProvider(selected);
  // Single store currency: charge every line in it (Stripe can't mix currencies
  // in one session).
  const storeCurrency = cfg.currency;

  // Shipping (when enabled): rates come from the shared zone calculator. Stripe
  // Checkout shows a STATIC list (it collects the address itself, after this), so
  // it gets the primary zone's options; zone-accurate per-address shipping is the
  // own-checkout (Lightning) path's job — Stripe can't recompute mid-session.
  const subtotalCents = lines.reduce((s, l) => s + l.unitPriceCents * l.qty, 0);
  const shipCalc = createConfigRatesCalculator(effectiveShipping);
  // The shopper pre-selects a destination on the cart (defaulted, editable), so
  // Stripe gets that zone's rates instead of always the first zone's. Stripe still
  // collects + confirms the full address on its page; this just sets which rates
  // it shows. Falls back to the first zone's country (e.g. buy-now, no selector).
  const countryField = form.get('country');
  const selectedCountry = countryField == null ? null : String(countryField).trim().toUpperCase();
  // Nullable on purpose: an invented fallback (say 'US' for a CU-only store)
  // would fail later as "we don't ship to US" — true but useless. The absence of
  // ANY Stripe-supported configured country is its own, configuration-level
  // problem and gets named as such before quoting or reserving.
  const stripeFallbackCountry =
    stripeAllowedCountries(shipCalc.allowedCountries(), shipCalc.hasCatchAll())[0] ?? null;
  // Absent → the supported fallback. PRESENT → taken as supplied, even when
  // malformed: stripeSessionDestination rejects anything that is not a real
  // alpha-2 code, so 'USA' becomes a refusal, not a silent quote for a
  // destination the shopper never chose. (Empty string counts as absent — that
  // is a selector that submitted nothing, not a chosen value.)
  const shipCountry = selectedCountry ? selectedCountry : stripeFallbackCountry;
  if (shippingApplies && shipCountry == null) {
    return redirect(
      `${errorPath}?error=${encodeURIComponent(
        tr(
          'The configured shipping destinations are not supported by card checkout. Please contact us to complete this order.',
          '当前配置的配送目的地不支持银行卡结账，请联系我们完成订单。',
        ),
      )}`,
      303,
    );
  }
  const quote = shippingApplies && shipCountry != null
    ? shipCalc.quoteFor({
        subtotalCents,
        country: shipCountry,
        itemWeightGrams: shipment.itemWeightGrams,
        missingWeight: shipment.missingWeight,
      })
    : null;
  // No options for a REQUIRED shipment blocks the order — sending Stripe an empty
  // option list (or an empty allowed_countries) is an API error, not "no shipping".
  if (quote && quote.options.length === 0) {
    const missing = quote.omitted.some((o) => o.reason === 'missing_weight');
    if (missing) {
      console.error(
        JSON.stringify({
          event: 'shipping_quote_blocked',
          reason: 'missing_weight',
          country: shipCountry,
          products: quote.missingWeight.map(
            (m) => lines.find((l) => l.product.id === m.productId)?.product.public_id ?? m.name,
          ),
        }),
      );
    }
    return redirect(
      `${errorPath}?error=${encodeURIComponent(
        missing
          ? tr(
              "We can't calculate shipping for one of these items right now. Please contact us to complete this order.",
              '暂时无法计算其中一件商品的运费，请联系我们完成订单。',
            )
          : quote.omitted.some((o) => o.reason === 'overweight')
            ? tr(
                'This order is too heavy for the available shipping services.',
                '该订单超出可用配送服务的重量上限。',
              )
            : tr(`Sorry, we don't ship to ${shipCountry} yet.`, `抱歉，我们目前不配送至 ${shipCountry}。`),
      )}`,
      303,
    );
  }
  // The session collects an address ONLY for the country the rates were priced
  // against. Any wider list lets the shopper keep a cheap zone's rate while
  // entering an address in an expensive one; a crafted country in the POST is
  // refused here, before inventory is reserved.
  const sessionCountries =
    quote && shipCountry
      ? stripeSessionDestination(shipCountry, shipCalc.allowedCountries(), shipCalc.hasCatchAll())
      : null;
  if (quote && !sessionCountries) {
    return redirect(
      `${errorPath}?error=${encodeURIComponent(
        tr(`Sorry, card checkout can't ship to ${shipCountry}.`, `抱歉，银行卡结账不支持配送至 ${shipCountry}。`),
      )}`,
      303,
    );
  }
  const shipping =
    quote && sessionCountries
      ? {
          addressCountries: sessionCountries,
          hasCatchAll: false,
          options: quote.options,
          shipmentWeightGrams: quote.shipmentWeightGrams,
        }
      : undefined;

  // Claim the order's public identity + guest credential BEFORE provider
  // handoff: the ord_ id ties reservation → pending payment → settled order,
  // and the access token is the only thing guest URLs carry. success_url points
  // at /order/<token>; the webhook stores the ord_ id on the order.
  const { publicId, accessToken } = await claimOrderIdentity(env.DB);
  const items = reservationItems(lines);
  const reserved = await reserveInventory(
    env.DB,
    publicId,
    items,
    reservationTtlSeconds(selected),
    selected,
    purgeStockProductCache,
  );
  if (!reserved) {
    await deleteGuestAccessIfUnsettled(env.DB, publicId);
    return redirect(
      `${errorPath}?error=${encodeURIComponent(tr('Some inventory just sold out — please review your cart.', '部分商品刚刚售罄，请检查购物车。'))}`,
      303,
    );
  }

  let checkoutUrl: string;
  try {
    await saveCheckoutNote(env.DB, publicId, orderNote);
    const result = await provider.createCheckout({
      lineItems: lines.map((l) => ({
        name: l.name,
        amountCents: l.unitPriceCents,
        currency: storeCurrency,
        quantity: l.qty,
        // Same image/placeholder resolution as the storefront, made absolute so
        // Stripe can fetch it (won't render from localhost).
        imageUrl: new URL(productImageUrl(l.imageKey ?? null, cfg.images.baseUrl), origin).href,
      })),
      successUrl: `${origin}/order/${accessToken}`,
      // Returning from a hosted checkout does not make that session unpayable,
      // so inventory remains held until its verified expiry/failure webhook.
      cancelUrl,
      shipping,
      allowPromotionCodes: settings.discountsEnabled ?? cfg.discounts.enabled,
      automaticTax: settings.taxEnabled ?? cfg.tax.enabled,
      // The line snapshot (each line with its note) that settlement reads back.
      orderItemsJson: compactItemsJson(items),
      // Provider metadata stays bounded (and NEVER carries the access token);
      // the cart snapshot is held in D1.
      metadata: {
        public_id: publicId,
        reservation_id: publicId,
      },
      accessToken,
    });
    checkoutUrl = result.url;
  } catch (error) {
    // Compensate the whole claim: stock hold AND the guest credential.
    await releaseInventoryReservation(env.DB, publicId, purgeStockProductCache);
    await deleteGuestAccessIfUnsettled(env.DB, publicId);
    throw error;
  }

  return Response.redirect(checkoutUrl, 303);
};

/**
 * Programmatic checkout for agents/tools. Body:
 *   { items: [{ product_id, quantity, style_id?, variant_id?, extra_ids?: string[], note? }], method? }
 * `product_id` is the prefixed public ID (`prod_…`) from the catalog; `slug` is
 * accepted as a documented convenience selector. `variant_id` (`var_…`) is
 * required for products that have a variant group; `extra_ids` (`xtra_…`) are
 * optional add-ons — all from the catalog (GET /api/products/:slug). `note` is an
 * optional buyer's note for THAT line (plain text, at most 300 characters).
 * Numeric row IDs are rejected with 400.
 * Resolves selectors → priced lines (variant/extra-aware), validates stock,
 * creates a hosted checkout session, and returns { checkout_url } as JSON — the
 * agent hands that URL to the human to pay (honest given agentic-payment
 * standards aren't settled). Reuses the same createCheckout() as the browser
 * flow, so shipping/tax/discounts behave the same.
 */
async function handleJsonCheckout(request: Request, url: URL): Promise<Response> {
  const origin = url.origin;

  // Early reject on the declared size, then enforce the cap on the bytes we
  // actually read — a missing/lying content-length header can't slip past.
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BYTES) {
    return cjson({ error: 'Checkout body is too large.' }, 413);
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return cjson({ error: 'Invalid request body.' }, 400);
  }
  if (new TextEncoder().encode(raw).length > MAX_JSON_BYTES) {
    return cjson({ error: 'Checkout body is too large.' }, 413);
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return cjson({ error: 'Invalid JSON body.' }, 400);
  }
  const rawItems = (body as { items?: unknown })?.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return cjson({ error: 'Body must be { "items": [{ "product_id": "prod_…", "quantity": number }] }.' }, 400);
  }
  if (rawItems.length > MAX_CHECKOUT_LINES) {
    return cjson({ error: `A checkout can contain at most ${MAX_CHECKOUT_LINES} lines.` }, 400);
  }

  // Optional { method } selects the rail; default = the store's default (first
  // available). Must be one the store actually offers.
  const jsonSettings = await getStoreSettings(env.DB);
  const available = enabledMethods(jsonSettings);
  if (available.length === 0) {
    return cjson({ error: 'This store is not accepting payments right now.' }, 503);
  }
  const requested =
    typeof (body as { method?: unknown }).method === 'string'
      ? ((body as { method: string }).method.trim() as PaymentMethod)
      : undefined;
  if (requested && !available.includes(requested)) {
    return cjson({ error: `Unsupported payment method "${requested}".`, available_methods: available }, 400);
  }
  const method: PaymentMethod = requested ?? available[0] ?? defaultMethod(jsonSettings);

  const cfg = getConfig();
  const effectiveShipping = shippingFor(jsonSettings).config;

  // Resolve each { product_id | slug, quantity, variant_id?, extra_ids? } → a
  // priced line, validating active + variant choice + stock. All identifiers
  // are prefixed public IDs from the catalog (GET /api/products/:slug); numeric
  // row IDs are never accepted.
  interface AgentLine extends LineDraft {
    style: ProductVariant | null;
    variant: ProductVariant | null;
    extras: ProductExtra[];
  }
  const lines: AgentLine[] = [];
  for (const raw of rawItems) {
    const r = raw as {
      product_id?: unknown;
      slug?: unknown;
      quantity?: unknown;
      variant_id?: unknown;
      style_id?: unknown;
      extra_ids?: unknown;
      custom_size?: unknown;
      custom_size_unit?: unknown;
      note?: unknown;
    };
    const qty = Number(r.quantity);

    // Product selector: prefixed public ID (canonical) or slug (convenience).
    let product: Product | null = null;
    let selector = '';
    if (r.product_id !== undefined) {
      const pid = parsePublicId(r.product_id, 'product');
      if (!pid) {
        return cjson(
          { error: 'Each "product_id" must be a prefixed public ID ("prod_…") — numeric IDs are not accepted.' },
          400,
        );
      }
      selector = pid;
      product = await getProductByPublicId(env.DB, pid);
    } else {
      const slug = typeof r.slug === 'string' ? r.slug.trim() : '';
      if (!slug) return cjson({ error: 'Each item needs a "product_id" (or "slug").' }, 400);
      selector = slug;
      product = await getProductBySlug(env.DB, slug);
    }
    if (!Number.isInteger(qty) || qty < 1) return cjson({ error: `Invalid quantity for "${selector}".` }, 400);
    if (!product || !product.active) return cjson({ error: `Product not found: ${selector}` }, 404);
    const slug = product.slug;

    const options = await listProductOptions(env.DB, product.id);
    if (options.variants.length && r.variant_id !== undefined && typeof r.variant_id !== 'string') {
      return cjson({ error: '"variant_id" must be a prefixed public ID ("var_…") — numeric IDs are not accepted.' }, 400);
    }
    const selection = selectProductOptions(options, r.style_id, r.variant_id);
    if ('error' in selection) {
      return cjson({
        error: selection.error === 'style' ? `"${slug}" needs a valid "style_id" when Styles are configured.`
          : `"${slug}" requires a valid "variant_id" (${product.variant_label || 'option'}).`,
        product_id: product.public_id,
        slug,
        variants: options.variants.map((v) => ({
          id: v.public_id, label: v.label, in_stock: options.styles.length
            ? options.styles.some((style) => style.active === 1 && style.stock > 0)
            : stockForOption(product, v) > 0,
        })),
        ...(options.styles.length ? { styles: options.styles.filter((s) => s.active === 1)
          .map((s) => ({ id: s.public_id, label: s.label, in_stock: s.stock > 0 })) } : {}),
      }, 400);
    }
    const { style, variant, stockOption } = selection;

    // Extras: keep the valid, active add-ons that belong to the product.
    let extras: ProductExtra[] = [];
    if (r.extra_ids !== undefined) {
      if (!Array.isArray(r.extra_ids)) {
        return cjson({ error: '"extra_ids" must be an array of "xtra_…" public IDs.' }, 400);
      }
      const wantExtras: string[] = [];
      for (const x of r.extra_ids) {
        const xid = parsePublicId(x, 'extra');
        if (!xid) {
          return cjson(
            { error: 'Every "extra_ids" entry must be a prefixed public ID ("xtra_…") — numeric IDs are not accepted.' },
            400,
          );
        }
        wantExtras.push(xid);
      }
      extras = wantExtras.length ? await getExtrasByPublicIds(env.DB, product.id, wantExtras) : [];
    }

    // A per-line note: optional plain text, validated exactly as the storefront
    // validates it. Invalid (not text, or too long) is a 400 naming the line —
    // never a silently shortened request.
    const note = parseItemNote(r.note);
    if (note === null) {
      return cjson(
        {
          error: `"note" for "${slug}" must be text of ${MAX_ITEM_NOTE_LENGTH} characters or fewer.`,
          product_id: product.public_id,
          slug,
        },
        400,
      );
    }

    // The explicit wrist measurement. Only a custom-size variant may carry one;
    // a custom-size variant MUST carry one, exactly as the storefront requires.
    let customSize: string | null = null;
    if (isCustomSizeVariant(variant)) {
      customSize = parseCustomSizeField(r.custom_size, r.custom_size_unit);
      if (!customSize) {
        return cjson(
          {
            error: `"${slug}" defines a custom size: pass "custom_size" and "custom_size_unit" ("cm" or "in").`,
            product_id: product.public_id,
            slug,
          },
          400,
        );
      }
    } else if (r.custom_size !== undefined || r.custom_size_unit !== undefined) {
      // Ignore rather than refuse: a client that always sends the fields is not
      // wrong, but an ordinary size must never be altered by them.
      customSize = null;
    }

    const availableStock = stockForOption(product, stockOption);
    if (availableStock < qty) {
      const label = [product.name, style?.label, variant?.label].filter(Boolean).join(' — ');
      return cjson(
        {
          error: availableStock <= 0 ? `${label} is sold out.` : `Only ${availableStock} of ${label} in stock.`,
          product_id: product.public_id,
          slug,
          available: availableStock,
        },
        409,
      );
    }

    lines.push({
      product,
      qty,
      name:
        product.name +
        (style ? ` — ${style.label}` : '') +
        (variant ? ` — ${variant.label}` : '') +
        (customSize ? ` (${customSize})` : '') +
        (extras.length ? ` (${extras.map((e) => e.label).join(', ')})` : ''),
      unitPriceCents: lineUnitPriceCents(product.price_cents, stockOption, extras),
      availableStock,
      ...checkoutOptionIds(style, variant),
      style,
      variant,
      extras,
      imageKey: style ? (await styleImages(env.DB, [style.id]))[0]?.image_key ?? null : product.image_key,
      ...(customSize ? { customSize } : {}),
      ...(note ? { note } : {}),
    });
  }

  // Order-level note: optional, and never a stand-in for a wrist size (each
  // custom line already carries its own measurement).
  const orderNote = parseOrderNote((body as { order_note?: unknown }).order_note);
  if (orderNote === null) {
    return cjson({ error: 'The order note must be 500 characters or fewer.' }, 400);
  }

  const storeCurrency = cfg.currency;
  const subtotalCents = lines.reduce((s, l) => s + l.unitPriceCents * l.qty, 0);
  const shipCalc = createConfigRatesCalculator(effectiveShipping);
  const stripeFallbackCountry =
    stripeAllowedCountries(shipCalc.allowedCountries(), shipCalc.hasCatchAll())[0] ?? null;
  // Weight comes from the D1 rows resolved above; a request body never supplies it.
  const shipment = shipmentWeightFor(lines);
  const shippingOn = effectiveShipping.enabled && shipment.shippingRequired;
  const quoteFor = (country: string) =>
    shipCalc.quoteFor({
      subtotalCents,
      country,
      itemWeightGrams: shipment.itemWeightGrams,
      missingWeight: shipment.missingWeight,
    });
  /** 422 with a reason an agent can act on, from the same quote the browser uses. */
  const productByRowId = new Map(lines.map((l) => [l.product.id, l.product]));
  const shippingProblem = (country: string, quote: ReturnType<typeof quoteFor>) => {
    if (quote.omitted.some((o) => o.reason === 'missing_weight')) {
      console.error(
        JSON.stringify({
          event: 'shipping_quote_blocked',
          reason: 'missing_weight',
          country: country.toUpperCase(),
          products: quote.missingWeight.map(
            (m) => productByRowId.get(m.productId)?.public_id ?? m.name,
          ),
        }),
      );
      return cjson(
        {
          error: 'Shipping cannot be calculated: some items have no shipping weight recorded.',
          reason: 'missing_weight',
          items: quote.missingWeight.map((m) => ({
            product_id: productByRowId.get(m.productId)?.public_id ?? null,
            slug: productByRowId.get(m.productId)?.slug ?? null,
            name: m.name,
          })),
        },
        422,
      );
    }
    if (quote.omitted.some((o) => o.reason === 'overweight')) {
      return cjson(
        {
          error: 'This order is too heavy for the available shipping services.',
          reason: 'overweight',
          shipment_weight_grams: quote.shipmentWeightGrams,
        },
        422,
      );
    }
    return cjson(
      { error: `This store does not ship to ${country.toUpperCase()}.`, reason: 'destination' },
      422,
    );
  };
  // The static preflight prices the FIRST configured country, which only Stripe
  // needs (its hosted page takes a fixed list before knowing the address). The
  // in-app rails must be judged solely on the ship_to they submit — quoting the
  // first zone here rejected orders that their own destination could serve.
  // Agents may choose the destination the Stripe session is priced for; without
  // one the first Stripe-supported configured country is used.
  // Absent/undefined → the supported fallback. Present in ANY other form — a
  // string of the wrong shape, a number, null — is a claim about the destination
  // and must be judged, not silently replaced with a different country.
  const shipCountryRaw = (body as { ship_country?: unknown }).ship_country;
  if (shipCountryRaw !== undefined && typeof shipCountryRaw !== 'string') {
    return cjson(
      { error: '"ship_country" must be an ISO 3166-1 alpha-2 string.', reason: 'destination' },
      422,
    );
  }
  const stripeCountry =
    shipCountryRaw === undefined ? stripeFallbackCountry : shipCountryRaw.trim().toUpperCase();
  if (shippingOn && method === 'stripe' && stripeCountry == null) {
    return cjson(
      {
        error:
          'None of the configured shipping destinations are supported by Stripe checkout. Pass "ship_country" or use another payment method.',
        reason: 'destination',
      },
      422,
    );
  }
  const hostedQuote =
    shippingOn && method === 'stripe' && stripeCountry != null ? quoteFor(stripeCountry) : null;
  if (hostedQuote && hostedQuote.options.length === 0) {
    return shippingProblem(stripeCountry ?? '', hostedQuote);
  }
  // Narrow the session to the quoted country (see the form path): a wider list
  // would let the payer keep this zone's rate while shipping to another.
  const sessionCountries =
    hostedQuote && stripeCountry
      ? stripeSessionDestination(stripeCountry, shipCalc.allowedCountries(), shipCalc.hasCatchAll())
      : null;
  if (hostedQuote && !sessionCountries) {
    return cjson(
      {
        error: `Stripe checkout cannot collect an address in ${stripeCountry}.`,
        reason: 'destination',
      },
      422,
    );
  }
  const shipping =
    hostedQuote && sessionCountries
      ? {
          addressCountries: sessionCountries,
          hasCatchAll: false,
          options: hostedQuote.options,
          shipmentWeightGrams: hostedQuote.shipmentWeightGrams,
        }
      : undefined;

  // The JSON API has no interactive step, so every rail that cannot collect an
  // address on a hosted page takes it as `ship_to` here: the agent supplies the
  // address, we price THAT country, and the chosen rate travels with the charge.
  // Without this, OpenNode and Demo reached their adapters with an unselected list
  // and charged nothing for shipping.
  const IN_APP_JSON_RAILS = ['lightning', 'opennode', 'demo'];
  const needsShipTo = shippingOn && IN_APP_JSON_RAILS.includes(method);
  let shipTo: ReturnType<typeof parseShipTo> = null;
  let chosen: { label: string; amountCents: number; pickup?: boolean } | undefined;
  let inAppQuote: ReturnType<typeof quoteFor> | null = null;

  if (needsShipTo) {
    shipTo = parseShipTo((body as { ship_to?: unknown }).ship_to);
    if (!shipTo) {
      return cjson(
        {
          error: `A shipped ${method} order needs a "ship_to" address: { email, name, line1, city, postal, country }.`,
          available_methods: available,
        },
        400,
      );
    }
    inAppQuote = quoteFor(shipTo.country);
    const shipOptions = inAppQuote.options;
    if (shipOptions.length === 0) return shippingProblem(shipTo.country, inAppQuote);
    const wantLabel =
      typeof (body as { shipping_label?: unknown }).shipping_label === 'string'
        ? (body as { shipping_label: string }).shipping_label
        : null;
    chosen = wantLabel ? shipOptions.find((o) => o.label === wantLabel) : shipOptions[0];
    if (!chosen) {
      return cjson(
        {
          error: `Unknown shipping_label "${wantLabel}".`,
          shipping_options: shipOptions.map((o) => ({ label: o.label, amount_cents: o.amountCents })),
        },
        400,
      );
    }
  }

  if (method === 'lightning' && shippingOn && shipTo && chosen && inAppQuote) {
    const { publicId: lnPublicId, accessToken: lnAccessToken } = await claimOrderIdentity(env.DB);
    const lnReserved = await reserveInventory(
      env.DB,
      lnPublicId,
      reservationItems(lines),
      reservationTtlSeconds('lightning'),
      'lightning',
      purgeStockProductCache,
    );
    if (!lnReserved) {
      await deleteGuestAccessIfUnsettled(env.DB, lnPublicId);
      return cjson({ error: 'Some inventory just sold out. Refresh the catalog and retry.' }, 409);
    }
    try {
      await saveCheckoutNote(env.DB, lnPublicId, orderNote);
      const minted = await mintLightningOrder(env.DB, await getLightningBackend(), {
        origin,
        publicId: lnPublicId,
        accessToken: lnAccessToken,
        currency: storeCurrency,
        subtotalCents,
        shippingCents: chosen.amountCents,
        shippingLabel: chosen.label,
        shippingWeightGrams: inAppQuote.shipmentWeightGrams,
        deliveryMethod: chosen.pickup ? 'pickup' : 'shipping',
        itemsJson: compactItemsJson(reservationItems(lines)),
        email: shipTo.email,
        shippingAddress: {
          name: shipTo.name,
          line1: shipTo.line1,
          line2: shipTo.line2,
          city: shipTo.city,
          state: shipTo.state,
          postal: shipTo.postal,
          country: shipTo.country,
        },
        reservationId: lnPublicId,
      });
      return cjson({
        method,
        available_methods: available,
        flow: 'invoice',
        checkout_url: minted.payUrl,
        order_status_url: `${origin}/order/${lnAccessToken}/status`,
        lightning: {
          invoice: minted.bolt11,
          amount_sat: minted.amountSat,
          payment_hash: minted.paymentHash,
          expires_at: minted.expiresAt,
        },
        order_public_id: lnPublicId,
        currency: storeCurrency.toUpperCase(),
        subtotal_cents: subtotalCents,
        shipping_cents: chosen.amountCents,
        shipping_label: chosen.label,
        total_cents: subtotalCents + chosen.amountCents,
        ship_to: shipTo,
        items: lines.map((l) => ({
          slug: l.product.slug,
          name: l.name,
          quantity: l.qty,
          variant: l.variant ? { id: l.variant.public_id, label: l.variant.label } : null,
          ...(l.style ? { style: { id: l.style.public_id, label: l.style.label } } : {}),
          extras: l.extras.map((e) => ({ id: e.public_id, label: e.label })),
          ...(l.note ? { note: l.note } : {}),
          unit_price_cents: l.unitPriceCents,
          line_total_cents: l.unitPriceCents * l.qty,
        })),
        note: 'Pay the BOLT11 `lightning.invoice` from any Lightning wallet — the total includes shipping, and the order captures your ship_to address. Settlement is confirmed by the webhook.',
      });
    } catch (error) {
      // The Lightning node can be briefly unreachable. Release the held stock and
      // the guest credential, and return a retryable 503 rather than a 500, so an
      // agent can back off + retry.
      await releaseInventoryReservation(env.DB, lnPublicId, purgeStockProductCache);
      await deleteGuestAccessIfUnsettled(env.DB, lnPublicId);
      console.error(
        JSON.stringify({
          event: 'lightning_invoice_failed',
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      return cjson(
        { error: 'Lightning is temporarily unavailable. Retry shortly, or use another method.', available_methods: available },
        503,
      );
    }
  }

  const { publicId, accessToken } = await claimOrderIdentity(env.DB);
  const provider = await getPaymentProvider(method);
  const items = reservationItems(lines);
  const reserved = await reserveInventory(
    env.DB,
    publicId,
    items,
    reservationTtlSeconds(method),
    method,
    purgeStockProductCache,
  );
  if (!reserved) {
    await deleteGuestAccessIfUnsettled(env.DB, publicId);
    return cjson({ error: 'Some inventory just sold out. Refresh the catalog and retry.' }, 409);
  }

  let result;
  try {
    await saveCheckoutNote(env.DB, publicId, orderNote);
    result = await provider.createCheckout({
      lineItems: lines.map((l) => ({
        name: l.name,
        amountCents: l.unitPriceCents,
        currency: storeCurrency,
        quantity: l.qty,
        imageUrl: new URL(productImageUrl(l.imageKey ?? null, cfg.images.baseUrl), origin).href,
      })),
      successUrl: `${origin}/order/${accessToken}`,
      cancelUrl: `${origin}/`,
      shipping: method === 'stripe' ? shipping : undefined,
      ...(chosen &&
        shipTo && {
          selectedShipping: {
            label: chosen.label,
            amountCents: chosen.amountCents,
            weightGrams: inAppQuote?.shipmentWeightGrams ?? null,
            deliveryMethod: chosen.pickup ? 'pickup' : 'shipping',
            address: {
              name: shipTo.name,
              line1: shipTo.line1,
              line2: shipTo.line2,
              city: shipTo.city,
              state: shipTo.state,
              postal: shipTo.postal,
              country: shipTo.country,
            },
            email: shipTo.email,
          },
        }),
      allowPromotionCodes: jsonSettings.discountsEnabled ?? cfg.discounts.enabled,
      automaticTax: jsonSettings.taxEnabled ?? cfg.tax.enabled,
      orderItemsJson: compactItemsJson(items),
      metadata: {
        public_id: publicId,
        reservation_id: publicId,
      },
      accessToken,
    });
  } catch (error) {
    await releaseInventoryReservation(env.DB, publicId, purgeStockProductCache);
    await deleteGuestAccessIfUnsettled(env.DB, publicId);
    throw error;
  }

  // Lightning: surface the BOLT11 invoice so an agent with a wallet can pay it
  // directly (no human, no /pay page). Settlement is confirmed by the existing
  // webhook → the order is recorded. Hosted providers expose checkout_url only.
  const ln = result.lightning;
  return cjson({
    method, // the rail used: 'stripe' | 'lightning' | 'opennode'
    available_methods: available, // what else this store offers
    flow: ln ? 'invoice' : 'redirect',
    checkout_url: result.url, // human fallback (QR page for Lightning, hosted page otherwise)
    order_status_url: `${origin}/order/${accessToken}/status`,
    ...(ln && {
      lightning: {
        invoice: ln.invoice,
        amount_sat: ln.amountSat,
        payment_hash: ln.paymentHash,
        expires_at: ln.expiresAt,
      },
    }),
    order_public_id: publicId,
    currency: storeCurrency.toUpperCase(),
    subtotal_cents: subtotalCents,
    // The rate this order was priced with, when the in-app step chose one —
    // the Lightning branch has always echoed it; demo/OpenNode should too.
    ...(chosen && {
      shipping_cents: chosen.amountCents,
      shipping_label: chosen.label,
      total_cents: subtotalCents + chosen.amountCents,
    }),
    items: lines.map((l) => ({
      slug: l.product.slug,
      name: l.name,
      quantity: l.qty,
      variant: l.variant ? { id: l.variant.public_id, label: l.variant.label } : null,
      ...(l.style ? { style: { id: l.style.public_id, label: l.style.label } } : {}),
      extras: l.extras.map((e) => ({ id: e.public_id, label: e.label })),
      ...(l.note ? { note: l.note } : {}),
      unit_price_cents: l.unitPriceCents,
      line_total_cents: l.unitPriceCents * l.qty,
    })),
    note: ln
      ? 'Pay the BOLT11 `lightning.invoice` from any Lightning wallet — no human needed; the order is recorded once settlement is confirmed. Or open checkout_url for the QR page.'
      : 'Open checkout_url to complete payment. Shipping, tax, and discounts (if enabled) are applied on the hosted checkout page.',
  });
}
