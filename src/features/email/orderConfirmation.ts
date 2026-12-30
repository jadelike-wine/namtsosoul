import { formatPrice, getConfig } from '../../config';
import type { Order, OrderItemWithImage, ShippingAddress } from '../orders/db';
import { orderReference } from '../orders/number';
import {
  productEmailImageUrl,
  type ImageDelivery,
} from '../products/image';
import { carrierName, trackingUrl } from '../orders/tracking';
import type { EmailMessage } from './provider';
import {
  PALETTE,
  emailShell,
  emailButton,
  emailLabel,
  emailItemsTable,
  escapeHtml,
  type TotalRow,
} from './layout';

/** A 48px product thumbnail cell (absolute URL so email clients can fetch it).
 *  `new URL` resolves both an absolute image base (R2 domain) and the relative
 *  /images route against the site origin. */
const thumbCell = (
  imageKey: string | null,
  baseUrl: string,
  imageDelivery: ImageDelivery,
  alt: string,
): string => {
  const src = productEmailImageUrl(
    imageKey,
    baseUrl,
    getConfig().images.baseUrl,
    imageDelivery,
  );
  return `<td style="width:60px;padding:10px 0;border-bottom:1px solid ${PALETTE.line};"><img src="${escapeHtml(src)}" width="48" height="48" alt="${escapeHtml(alt)}" style="display:block;border-radius:4px;object-fit:cover;background:${PALETTE.paper};" /></td>`;
};

/** Order date for the receipt (audit ㉟: the confirmation carried no date, so
 *  it could not serve as a dated record). Stored created_at is UTC
 *  ('YYYY-MM-DD HH:MM:SS' or ISO); format in UTC so the printed date never
 *  drifts with the reader's zone. Malformed input returns null — never
 *  fabricate a date. */
export function orderDateLabel(createdAt: string): string | null {
  const ms = Date.parse(createdAt.includes('T') ? createdAt : `${createdAt.replace(' ', 'T')}Z`);
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(ms);
}

/** Uppercase ISO code for the total label (audit ㉟: bare '$' left the charged
 *  currency unstated). Null when the stored value is not a 3-letter code. */
const currencyCode = (order: Order): string | null => {
  const code = order.currency?.trim().toUpperCase();
  return code && /^[A-Z]{3}$/.test(code) ? code : null;
};

const totalLabel = (order: Order): string => {
  const code = currencyCode(order);
  return code ? `Total (${code})` : 'Total';
};

/** Plain-text receipt lines: unit price appears when quantity > 1 so the line
 *  total reconciles (audit ㉟); a line's own note follows it, indented, so it
 *  can never be read as belonging to the item above or to the whole order. */
const lineRowsText = (
  items: OrderItemWithImage[],
  money: (cents: number) => string,
): string[] =>
  items.flatMap((it) => [
    it.quantity > 1
      ? `${it.name} × ${it.quantity} @ ${money(it.price_cents)}: ${money(it.price_cents * it.quantity)}`
      : `${it.name} × ${it.quantity}: ${money(it.price_cents * it.quantity)}`,
    ...(it.note ? [`    Note: ${it.note.replace(/\n/g, '\n    ')}`] : []),
  ]);

/** HTML line items matching lineRowsText. */
const lineItemsHtml = (
  items: OrderItemWithImage[],
  baseUrl: string,
  imageDelivery: ImageDelivery,
  money: (cents: number) => string,
) =>
  items.map((it) => ({
    thumb: thumbCell(it.image_key, baseUrl, imageDelivery, it.name),
    name: it.name,
    quantity: it.quantity,
    amount: money(it.price_cents * it.quantity),
    unitPrice: it.quantity > 1 ? money(it.price_cents) : null,
    note: it.note,
  }));

/** Subtotal / shipping / discount / tax / total, as on a receipt. The
 *  subtotal row appears whenever any adjustment does — without it a customer
 *  cannot reconcile the line items against the total. */
function totalRows(
  order: Order,
  items: OrderItemWithImage[],
  money: (cents: number) => string,
): TotalRow[] {
  const subtotal = items.reduce((sum, it) => sum + it.price_cents * it.quantity, 0);
  const adjusted =
    order.shipping_cents > 0 || order.discount_cents > 0 || order.tax_cents > 0;
  return [
    ...(adjusted ? [{ label: 'Subtotal', amount: money(subtotal) }] : []),
    ...(order.shipping_cents > 0 ? [{ label: 'Shipping', amount: money(order.shipping_cents) }] : []),
    ...(order.discount_cents > 0
      ? [{ label: 'Discount', amount: `&minus;${money(order.discount_cents)}` }]
      : []),
    ...(order.tax_cents > 0 ? [{ label: 'Tax', amount: money(order.tax_cents) }] : []),
    { label: totalLabel(order), amount: money(order.amount_total_cents), strong: true },
  ];
}

/** One-line-per-field shipping address, blank lines dropped. */
function formatShipAddress(order: Order): string {
  if (!order.ship_address) return '-';
  const a = JSON.parse(order.ship_address) as ShippingAddress;
  return [
    a.name,
    a.line1,
    a.line2,
    [a.city, a.state, a.postal].filter(Boolean).join(', '),
    a.country,
    // Phone is collected on the PayPal path for carriers/customs; show it
    // wherever the address is shown so it can actually be used (audit ⑬).
    a.phone?.trim() ? `Phone: ${a.phone.trim()}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Order-level note lines for the plain-text body, indented under their label
 *  so they can never be read as an item note. Empty when no note was given. */
const orderNoteText = (orderNote?: string | null): string[] =>
  orderNote ? ['', 'Order note:', ...orderNote.split('\n').map((line) => `    ${line}`)] : [];

/** The same note for the HTML body: escaped text, line breaks kept. */
const orderNoteHtml = (orderNote?: string | null): string =>
  orderNote
    ? emailLabel('Order note') +
      `<p style="margin:0;font-size:14px;line-height:1.6;">${escapeHtml(orderNote).replace(/\n/g, '<br>')}</p>`
    : '';

/**
 * Build the order-confirmation email for a paid order. `order.email` must be set.
 * `baseUrl` is the site origin (e.g. https://shop.example.com) for the order link.
 */
export function orderConfirmationEmail(
  order: Order,
  items: OrderItemWithImage[],
  baseUrl: string,
  storeName: string,
  imageDelivery: ImageDelivery = 'original',
  /** Tokenized guest link (allowlisted email position); null = omit the link. */
  guestOrderUrl?: string | null,
  /** The order-level note (checkout_notes); null/absent = none was given. */
  orderNote?: string | null,
): EmailMessage {
  const num = orderReference(order.public_id);
  const money = (cents: number) => formatPrice(cents, order.currency);
  const orderUrl = guestOrderUrl ?? null;
  const hasDigital = items.some((item) => Boolean(item.file_key));

  const rows = lineRowsText(items, money);
  const orderDate = orderDateLabel(order.created_at);

  const subtotal = items.reduce((sum, it) => sum + it.price_cents * it.quantity, 0);
  const adjusted =
    order.shipping_cents > 0 || order.discount_cents > 0 || order.tax_cents > 0;
  const shipText = order.ship_address ? formatShipAddress(order) : null;

  const text = [
    `Thanks for your order!`,
    ``,
    `Order #${num}, ${storeName}`,
    ...(orderDate ? [`Order date: ${orderDate}`] : []),
    ``,
    ...rows,
    ...(adjusted ? [`Subtotal: ${money(subtotal)}`] : []),
    ...(order.shipping_cents > 0 ? [`Shipping: ${money(order.shipping_cents)}`] : []),
    ...(order.discount_cents > 0 ? [`Discount: -${money(order.discount_cents)}`] : []),
    ...(order.tax_cents > 0 ? [`Tax: ${money(order.tax_cents)}`] : []),
    `${totalLabel(order)}: ${money(order.amount_total_cents)}`,
    ...orderNoteText(orderNote),
    ...(shipText ? [``, `Ship to:`, shipText] : []),
    ...(hasDigital && orderUrl ? [``, `Your download is ready.`] : []),
    ...(orderUrl ? [``, `View your order: ${orderUrl}`] : []),
    ``,
    `Questions about this order? Just reply to this email.`,
  ].join('\n');

  const html = emailShell({
    storeName,
    preheader: `Order #${num} is confirmed. We'll email you again when it ships.`,
    heading: 'Thanks for your order',
    subheading: `Order #${num} is confirmed. We'll email you again when it ships.`,
    body:
      (orderDate
        ? `<p style="margin:0;font-size:14px;color:${PALETTE.muted};">Order date: ${escapeHtml(orderDate)}</p>`
        : '') +
      emailItemsTable(
        lineItemsHtml(items, baseUrl, imageDelivery, money),
        totalRows(order, items, money),
      ) +
      orderNoteHtml(orderNote) +
      (shipText
        ? emailLabel('Ship to') +
          `<p style="margin:0;font-size:14px;line-height:1.6;">${escapeHtml(shipText).replace(/\n/g, '<br>')}</p>`
        : '') +
      (hasDigital && orderUrl
        ? `<p style="margin:20px 0 0;font-size:14px;">Your download is ready.</p>`
        : '') +
      (orderUrl ? emailButton(orderUrl, 'View your order') : ''),
    footer: `Questions about this order? Just reply to this email.`,
  });

  return {
    to: order.email!,
    subject: `Your ${storeName} order #${num}`,
    html,
    text,
  };
}

/**
 * Build the store-owner "new order" notification. `to` is the owner address;
 * `baseUrl` is the site origin for the admin order link.
 */
export function orderNotificationEmail(
  order: Order,
  items: OrderItemWithImage[],
  to: string,
  baseUrl: string,
  storeName: string,
  imageDelivery: ImageDelivery = 'original',
  /** The order-level note (checkout_notes); null/absent = none was given. */
  orderNote?: string | null,
): EmailMessage {
  const publicId = order.public_id ?? '—';
  // ASCII hyphen on purpose: a non-ASCII char anywhere in a header forces RFC
  // 2047 encoded-words, which read as "=?utf-8?b?...?=" in raw logs. The em
  // dashes in the BODY are fine — bodies declare their charset.
  const subjectPublicId = order.public_id ? ` - ${order.public_id}` : '';
  const money = (cents: number) => formatPrice(cents, order.currency);
  const shipText = formatShipAddress(order);
  const adminUrl = `${baseUrl}/admin/orders/${order.public_id ?? order.id}`;

  // Same shape as the customer receipt.
  const rows = lineRowsText(items, money);
  const orderDate = orderDateLabel(order.created_at);

  const text = [
    `New order #${order.id}`,
    `Public ID: ${publicId}`,
    ...(orderDate ? [`Order date: ${orderDate}`] : []),
    ``,
    `Customer: ${order.email ?? '-'}`,
    ``,
    `Ship to:`,
    shipText,
    ``,
    ...rows,
    ...(order.shipping_cents > 0 ? [`Shipping: ${money(order.shipping_cents)}`] : []),
    ...(order.discount_cents > 0 ? [`Discount: -${money(order.discount_cents)}`] : []),
    ...(order.tax_cents > 0 ? [`Tax: ${money(order.tax_cents)}`] : []),
    `${totalLabel(order)}: ${money(order.amount_total_cents)}`,
    ...orderNoteText(orderNote),
    ``,
    `View in admin: ${adminUrl}`,
  ].join('\n');

  const html = emailShell({
    storeName,
    heading: `New order #${order.id}`,
    subheading: `${money(order.amount_total_cents)} from ${escapeHtml(order.email ?? 'an unknown address')}`,
    body:
      emailLabel('Order identifiers') +
      `<p style="margin:0;font-size:14px;line-height:1.6;">Order #${order.id}<br><span style="font-family:monospace;">${escapeHtml(publicId)}</span>${orderDate ? `<br>Order date: ${escapeHtml(orderDate)}` : ''}</p>` +
      emailLabel('Ship to') +
      `<p style="margin:0;font-size:14px;line-height:1.6;">${escapeHtml(shipText).replace(/\n/g, '<br>')}</p>` +
      emailItemsTable(
        lineItemsHtml(items, baseUrl, imageDelivery, money),
        totalRows(order, items, money),
      ) +
      orderNoteHtml(orderNote) +
      emailButton(adminUrl, 'View in admin'),
  });

  return {
    to,
    // Replying to the alert should reach the buyer, not the send-only from.
    ...(order.email ? { replyTo: order.email } : {}),
    subject: `New ${storeName} order #${order.id}${subjectPublicId}`,
    html,
    text,
  };
}

/** Build the "your order has shipped" email. `order.email` must be set. */
export function orderShippedEmail(
  order: Order,
  storeName: string,
  /** Tokenized guest link (allowlisted email position); null = omit the link. */
  guestOrderUrl?: string | null,
): EmailMessage {
  const num = orderReference(order.public_id);
  const url = trackingUrl(order.tracking_carrier, order.tracking_number);
  const orderUrl = guestOrderUrl ?? null;

  const shipText = order.ship_address ? formatShipAddress(order) : null;
  const text = [
    `Your order #${num} has shipped!`,
    ...(shipText ? [``, `Ship to:`, shipText] : []),
    ...(order.tracking_number
      ? [
          ``,
          `Carrier: ${carrierName(order.tracking_carrier)}`,
          `Tracking: ${order.tracking_number}`,
          ...(url ? [`Track it: ${url}`] : []),
        ]
      : []),
    ...(orderUrl ? [``, `View your order: ${orderUrl}`] : []),
  ].join('\n');

  const trackingHtml = order.tracking_number
    ? emailLabel('Tracking') +
      `<p style="margin:0;font-size:14px;line-height:1.6;">
        ${escapeHtml(carrierName(order.tracking_carrier))}<br>
        ${
          url
            ? `<a href="${url}" style="color:${PALETTE.brand};font-weight:600;">${escapeHtml(order.tracking_number)}</a>`
            : escapeHtml(order.tracking_number)
        }
      </p>`
    : '';

  const html = emailShell({
    storeName,
    preheader: `Order #${num} shipped.`,
    heading: 'Your order is on its way',
    subheading: `Order #${num} shipped.`,
    body:
      (shipText
        ? emailLabel('Ship to') +
          `<p style="margin:0;font-size:14px;line-height:1.6;">${escapeHtml(shipText).replace(/\n/g, '<br>')}</p>`
        : '') +
      trackingHtml +
      (url
        ? emailButton(url, 'Track your package')
        : orderUrl
          ? emailButton(orderUrl, 'View your order')
          : ''),
    footer: orderUrl && url ? `Order details: <a href="${orderUrl}" style="color:${PALETTE.muted};">${orderUrl}</a>` : undefined,
  });

  return {
    to: order.email!,
    subject: `Your ${storeName} order #${num} has shipped`,
    html,
    text,
  };
}

/**
 * Refund notice. Sent once per newly recognised refund — the amount the total
 * just advanced by, not the cumulative total — so a partial refund followed by
 * another reads as two distinct amounts rather than one growing number.
 *
 * `refundedCents` is the running total, shown only when it differs from this
 * refund, i.e. when there was an earlier one.
 */
export function orderRefundedEmail(
  order: Order,
  refundCents: number,
  refundedCents: number,
  storeName: string,
  /** Tokenized guest link (allowlisted email position); null = omit the link. */
  guestOrderUrl?: string | null,
): EmailMessage {
  const num = orderReference(order.public_id);
  const orderUrl = guestOrderUrl ?? null;
  const full = refundedCents >= order.amount_total_cents;
  const remaining = Math.max(0, order.amount_total_cents - refundedCents);
  const method = order.payment_method;

  // How the money actually gets back differs per rail, and the honest answer is
  // "it depends on your bank" for cards. Saying nothing invites a support email.
  const timing =
    method === 'stripe' || method === null
      ? 'Card refunds usually appear within 5-10 business days, depending on your bank.'
      : 'The refund was sent back over the same payment method you used.';

  // Prices in the ORDER's currency, not the store's current one — an order
  // placed before a currency change must still read back in what was charged.
  const money = (cents: number) => formatPrice(cents, order.currency);

  const priorLine =
    refundedCents > refundCents ? `Total refunded so far: ${money(refundedCents)}` : null;

  const text = [
    full ? `Your order #${num} has been refunded.` : `A refund was issued for order #${num}.`,
    ``,
    `Refunded: ${money(refundCents)}`,
    ...(priorLine ? [priorLine] : []),
    ...(full ? [] : [`Still paid: ${money(remaining)}`]),
    ``,
    timing,
    ...(orderUrl ? [``, `View your order: ${orderUrl}`] : []),
  ].join('\n');

  const rows: TotalRow[] = [
    { label: 'Refunded', amount: money(refundCents), strong: true },
    ...(priorLine ? [{ label: 'Total refunded', amount: money(refundedCents) }] : []),
    ...(full ? [] : [{ label: 'Still paid', amount: money(remaining) }]),
  ];

  const html = emailShell({
    storeName,
    heading: full ? 'Your order has been refunded' : 'A refund is on its way',
    subheading: `Order #${num}`,
    body:
      emailLabel('Refund') +
      `<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;">${rows
        .map(
          (r) =>
            `<tr><td style="padding:4px 0;font-size:14px;color:${PALETTE.muted};">${escapeHtml(r.label)}</td>` +
            `<td align="right" style="padding:4px 0;font-size:14px;${r.strong ? 'font-weight:600;' : ''}">${escapeHtml(r.amount)}</td></tr>`,
        )
        .join('')}</table>` +
      `<p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:${PALETTE.muted};">${escapeHtml(timing)}</p>` +
      (orderUrl ? emailButton(orderUrl, 'View your order') : ''),
  });

  return {
    to: order.email!,
    subject: full
      ? `Your ${storeName} order #${num} has been refunded`
      : `A refund for your ${storeName} order #${num}`,
    html,
    text,
  };
}
