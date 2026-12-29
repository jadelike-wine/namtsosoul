import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  addCartItem,
  CART_QTY_MAX,
  parseAddQuantity,
  poolQuantity,
  readCart,
  resolveCart,
  stockPoolId,
  writeCart,
} from '../../features/cart/cart';
import { availableStock } from '../../features/products/stock';
import { parseCartKey } from '../../features/cart/key';
import { getProductByPublicId } from '../../features/products/db';
import { listProductOptions, getExtrasByPublicIds } from '../../features/products/variants';
import { productSelectionHref, selectProductOptions } from '../../features/products/options';
import { parsePublicId } from '../../features/ids/publicId.ts';
import { getStoreSettings } from '../../features/settings/db';
import { localeFromCookie, localized } from '../../features/i18n/locale';
import { MAX_ITEM_NOTE_LENGTH, parseItemNote } from '../../features/orders/itemNote.ts';
import { isCustomSizeVariant, parseCustomSizeField } from '../../features/products/braceletSize';
import {
  cartHasProduct,
  isAddonServiceSlug,
  withoutProductLines,
} from '../../features/storefront/addonServices';

export const prerender = false;

// POST /api/cart — add / update / remove a line, then back to the cart.
// Lines are keyed by product[:variant][#extras][@note] public-ID tuples. `add`
// resolves the chosen variant + extras (validated against D1) and takes the
// quantity and the optional per-item note; `update`/`remove` act on the line
// key. Numeric row IDs are never accepted.
export const POST: APIRoute = async ({ request, cookies, url, redirect }) => {
  const form = await request.formData();
  const action = String(form.get('_action'));
  const cart = readCart(cookies);
  // Every message this route surfaces travels through a redirect or a plain
  // text body, so it is composed here rather than in a template.
  const tr = (en: string, zh: string) => localized(localeFromCookie(cookies.get('locale')?.value), en, zh);
  const partial = request.headers.get('x-partial') === '1';
  const secure = url.protocol === 'https:';
  // Cart switched off in Settings → browse-only; refuse all cart mutations.
  if (!(await getStoreSettings(env.DB)).cartEnabled) {
    return partial ? new Response(null, { status: 204 }) : redirect('/', 303);
  }
  const done = () =>
    partial ? new Response(null, { status: 204 }) : redirect('/cart', 303);

  // A refused change is never silent. The cart drawer's fetch (partial) gets the
  // message as text plus the field to flag; a plain form post is sent back to a
  // page that shows it. Both keep the cart exactly as it was.
  const refuse = (
    status: number,
    message: string,
    field: '' | 'qty' | 'item_note' | 'custom_size',
    backTo = '/cart',
  ): Response =>
    partial
      ? new Response(message, { status, headers: { 'x-cart-field': field } })
      : redirect(`${backTo}${backTo.includes('?') ? '&' : '?'}error=${encodeURIComponent(message)}`, 303);
  const tooLarge = (field: '' | 'item_note' | 'custom_size', backTo: string): Response =>
    refuse(
      413,
      field
        ? tr(
            'Your cart is full and cannot hold this note. Shorten it or remove an item, then try again.',
            '购物车空间不足，无法保存这条备注。请缩短备注或移除部分商品后重试。',
          )
        : tr(
            'Your cart is full. Remove an item, then try again.',
            '购物车已满，请先移除部分商品再试。',
          ),
      field,
      backTo,
    );

  // ── remove a blessing service by product: the add-on bar toggles a card
  // off without knowing the exact line key (a service added from its own
  // page may carry a note). Restricted to add-on services — every other
  // product still removes by exact line key below.
  if (action === 'remove' && !String(form.get('key') ?? '')) {
    const productPublicId = parsePublicId(form.get('product_id'), 'product');
    const product = productPublicId
      ? await getProductByPublicId(env.DB, productPublicId)
      : null;
    if (product?.public_id && isAddonServiceSlug(product.slug)) {
      const next = withoutProductLines(cart.items, cart.notes, product.public_id);
      cart.items = next.items;
      cart.notes = next.notes;
      if (!writeCart(cookies, cart, secure)) return tooLarge('', '/cart');
    }
    return done();
  }

  // ── update / remove: operate on the exact line key ──────────────────────────
  if (action === 'update' || action === 'remove') {
    const key = String(form.get('key') ?? '');
    if (parseCartKey(key) && cart.items[key] !== undefined) {
      // A line's note goes wherever the line goes: it can never be left behind
      // on a key that is no longer in the cart.
      if (action === 'remove') {
        delete cart.items[key];
        delete cart.notes[key];
      } else {
        const raw = String(form.get('qty') ?? '').trim();
        const qty = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
        if (!Number.isInteger(qty)) {
          return refuse(
            422,
            tr(`Please enter a quantity from 0 to ${CART_QTY_MAX}.`, `请输入 0 到 ${CART_QTY_MAX} 之间的数量。`),
            'qty',
          );
        }
        if (qty === 0) {
          delete cart.items[key];
          delete cart.notes[key];
        } else if (qty > CART_QTY_MAX) {
          // Refused, not silently clamped — same stance as add.
          return refuse(
            422,
            tr(`Please enter a quantity from 0 to ${CART_QTY_MAX}.`, `请输入 0 到 ${CART_QTY_MAX} 之间的数量。`),
            'qty',
          );
        } else {
          // Validate against D1 stock, counting the other lines that draw on
          // the same pool. A line that no longer resolves (inactive product,
          // gone option) keeps the old behaviour: quantity is stored and the
          // cart page surfaces the line as unavailable.
          const { lines } = await resolveCart(env.DB, cart);
          const line = lines.find((l) => l.key === key);
          if (line && isAddonServiceSlug(line.product.slug)) {
            // One dedication per order, however the quantity was reached.
            cart.items[key] = 1;
          } else if (line) {
            const poolId = stockPoolId(line.product.public_id ?? '', line.style, line.variant);
            const others = poolQuantity(lines, poolId, key);
            if (others + qty > line.availableStock) {
              return refuse(
                409,
                line.availableStock <= 0
                  ? tr('This item is sold out.', '该商品已售罄。')
                  : tr(
                      `Only ${line.availableStock} available — your cart already holds ${others} of them.`,
                      `仅剩 ${line.availableStock} 件，购物车中已有 ${others} 件。`,
                    ),
                'qty',
              );
            }
            cart.items[key] = qty;
          } else {
            cart.items[key] = qty;
          }
        }
      }
    }
    if (!writeCart(cookies, cart, secure)) return tooLarge('', '/cart');
    return done();
  }

  // ── add: product + (required) variant + (optional) extras + qty + note ─────
  const productPublicId = parsePublicId(form.get('product_id'), 'product');
  const product = productPublicId ? await getProductByPublicId(env.DB, productPublicId) : null;
  if (!product || !product.active || !product.public_id) return done();
  // A blessing service is bought once per order (one dedication covers every
  // item), so a repeat add — double tap, stale page, no-JS revisit — is a
  // no-op rather than a second copy in the cart.
  if (isAddonServiceSlug(product.slug) && cartHasProduct(cart.items, product.public_id)) {
    return done();
  }
  const backTo = productSelectionHref(product.slug!, form.get('style_id'), form.get('variant_id'));

  // The quantity is the shopper's own claim about the order, so it is validated
  // rather than corrected: 0, negatives, decimals, and anything past the line
  // maximum are refused instead of quietly becoming a different order.
  const parsedQty = parseAddQuantity(form.get('qty'));
  // A blessing service is one per order: whatever quantity arrived, one copy.
  const qty = parsedQty !== null && isAddonServiceSlug(product.slug) ? 1 : parsedQty;
  if (qty === null) {
    return refuse(
      422,
      tr(`Please enter a quantity from 1 to ${CART_QTY_MAX}.`, `请输入 1 到 ${CART_QTY_MAX} 之间的数量。`),
      'qty',
      backTo,
    );
  }
  // Null = not text, or too long. An over-long note is refused, never truncated:
  // half a custom request is worse than a message asking for a shorter one.
  const note = parseItemNote(form.get('item_note'));
  if (note === null) {
    return refuse(
      422,
      tr(
        `Please keep the note to ${MAX_ITEM_NOTE_LENGTH} characters or fewer.`,
        `商品备注不能超过 ${MAX_ITEM_NOTE_LENGTH} 个字符。`,
      ),
      'item_note',
      backTo,
    );
  }

  // Variant is required when the product has any.
  const selection = selectProductOptions(await listProductOptions(env.DB, product.id),
    form.get('style_id'), form.get('variant_id'));
  if ('error' in selection) {
    const label = product.variant_label || (form.get('style_id') ? 'size' : 'option');
    const message = selection.error === 'style' ? tr('Please choose an available Style.', '请选择可购买的款式。')
      : tr(`Please choose a ${label}.`, `请选择${label}。`);
    return refuse(422, message, '', backTo);
  }
  const { style, variant, stockOption } = selection;
  // Stock is checked against the whole pool, including what the cart already
  // holds of it (another note/size line of the same pool still draws the same
  // finite inventory) — sold-out and over-stock adds are refused here instead
  // of surfacing only at checkout.
  const stock = availableStock(product, stockOption);
  const poolId = stockPoolId(product.public_id, style, variant);
  const already = poolQuantity((await resolveCart(env.DB, cart)).lines, poolId);
  if (already + qty > stock) {
    const label = style ? tr('This Style', '此款式') : tr('This item', '该商品');
    return refuse(409, stock <= 0 ? tr(`${label} is sold out.`, `${label}已售罄。`)
      : tr(
          `Only ${stock} available${already ? ` — your cart already holds ${already} of them` : ''}.`,
          `仅剩 ${stock} 件${already ? `，购物车中已有 ${already} 件` : ''}。`,
        ), 'qty', backTo);
  }
  let customSize: string | null = null;
  if (isCustomSizeVariant(variant)) {
    // A custom-size option needs an actual measurement, not just a note that
    // happens to mention one: the size is its own field, so the merchant is not
    // left guessing (and two different sizes stay two cart lines).
    customSize = parseCustomSizeField(form.get('custom_size'), form.get('custom_size_unit'));
    if (!customSize) {
      return refuse(
        422,
        tr(
          'Please enter your wrist size (1–100 cm, or the same in inches).',
          '请填写手围尺寸（1–100 厘米，或等值英寸）。',
        ),
        'custom_size',
        backTo,
      );
    }
  }

  // Extras: keep only valid, active ones that belong to the product.
  const wantExtras = form
    .getAll('extra')
    .map((v) => parsePublicId(v, 'extra'))
    .filter((v): v is string => v !== null);
  const extras = wantExtras.length
    ? await getExtrasByPublicIds(env.DB, product.id, wantExtras)
    : [];

  // Merging is by line identity INCLUDING the note: the same item with the same
  // note adds to one line, the same item with a different note becomes its own
  // line. Null = the result would not fit the cart cookie.
  const next = addCartItem(cart, {
    productPublicId: product.public_id,
    variantPublicId: variant?.public_id ?? null,
    stylePublicId: style?.public_id,
    extraPublicIds: extras.flatMap((e) => (e.public_id ? [e.public_id] : [])),
    ...(customSize ? { customSize } : {}),
    qty,
    note,
  });
  if (!next) return tooLarge(note ? 'item_note' : '', backTo);

  writeCart(cookies, next, secure);
  return done();
};
