import { env } from 'cloudflare:workers';
import { purgeStockProductCache } from '../../cache/purge';
import { deliverOrderNotifications } from '../../email/outbox';
import { getOrderByProviderSessionId, recordPaidOrder } from '../../orders/db';
import { claimOrderIdentity, deleteGuestAccessIfUnsettled, getGuestAccess } from '../../orders/guestAccess';
import {
  getActiveReservationItems, markInventoryReservationTerminal, reserveInventory,
} from '../../orders/reservations';
import type { StoreSettings } from '../../settings/db';
import {
  type PayPalConfig, type PayPalOrder, type PayPalCapture, PayPalError, matchesOrder, paypalRequest,
  validPayPalId, verifiedCapture,
} from './api';
import type { CheckoutSnapshot } from './checkout';

export type Status = 'pending' | 'processing' | 'paid' | 'failed' | 'cancelled' |
  'refunded' | 'partially_refunded' | 'reversed';

export interface CheckoutRow {
  public_id: string;
  environment: 'sandbox' | 'live';
  session_id: string;
  status: Status;
  merchant_id: string;
  order_id: string | null;
  capture_id: string | null;
  amount_cents: number;
  currency: string;
  snapshot: string;
  paid_at: string | null;
  refunded_at: string | null;
}

export const orderPath = (id: string) => `/v2/checkout/orders/${id}`;
const dollars = (cents: number) => (cents / 100).toFixed(2);

export async function checkoutForSession(session: string, config: PayPalConfig) {
  return env.DB.prepare(`SELECT * FROM paypal_checkouts WHERE environment = ? AND session_id = ?
    AND status NOT IN ('cancelled','failed')`)
    .bind(config.mode, session).first<CheckoutRow>();
}

export function checkoutByPublicId(publicId: string | null) {
  return env.DB.prepare('SELECT * FROM paypal_checkouts WHERE public_id = ?')
    .bind(publicId).first<CheckoutRow>();
}

export async function startCheckout(session: string, config: PayPalConfig, snapshot: CheckoutSnapshot) {
  const { publicId } = await claimOrderIdentity(env.DB);
  const inserted = await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO paypal_checkouts
      (public_id, session_id, environment, merchant_id, amount_cents, currency, snapshot)
      VALUES (?, ?, ?, ?, ?, 'USD', ?)`)
      .bind(publicId, session, config.mode, config.merchantId, snapshot.subtotal + snapshot.shipping, JSON.stringify(snapshot)),
    env.DB.prepare(`INSERT INTO checkout_notes (order_public_id, note)
      SELECT public_id, ? FROM paypal_checkouts WHERE public_id = ? AND ? <> ''`)
      .bind(snapshot.fields.note, publicId, snapshot.fields.note),
  ]);
  if (!inserted[0].meta.changes) await deleteGuestAccessIfUnsettled(env.DB, publicId);
  return checkoutForSession(session, config);
}

export async function closeCheckout(row: CheckoutRow, status: 'cancelled' | 'failed', from: 'pending' | 'processing') {
  const changed = await env.DB.prepare('UPDATE paypal_checkouts SET status = ? WHERE public_id = ? AND status = ?')
    .bind(status, row.public_id, from).run();
  if (changed.meta.changes) await markInventoryReservationTerminal(env.DB, row.public_id, 'failed', purgeStockProductCache);
  return Boolean(changed.meta.changes);
}

export async function createPayPalOrder(row: CheckoutRow, config: PayPalConfig) {
  if (row.order_id) return row.order_id;
  const snap = JSON.parse(row.snapshot) as CheckoutSnapshot;
  const reserved = await getActiveReservationItems(env.DB, row.public_id) ??
    (await reserveInventory(env.DB, row.public_id, snap.items, 1800, 'paypal', purgeStockProductCache) ||
      await getActiveReservationItems(env.DB, row.public_id));
  if (!reserved) {
    await closeCheckout(row, 'failed', 'pending');
    return null;
  }
  const address = snap.address;
  const remote = await paypalRequest<PayPalOrder>(config, '/v2/checkout/orders', {
    intent: 'CAPTURE',
    purchase_units: [{
      reference_id: row.public_id,
      custom_id: row.public_id,
      payee: { merchant_id: config.merchantId },
      amount: {
        currency_code: row.currency, value: dollars(row.amount_cents),
        breakdown: {
          item_total: { currency_code: row.currency, value: dollars(snap.subtotal) },
          shipping: { currency_code: row.currency, value: dollars(snap.shipping) },
        },
      },
      ...(address && { shipping: {
        name: { full_name: address.name },
        address: {
          address_line_1: address.line1,
          ...(address.line2 && { address_line_2: address.line2 }),
          admin_area_2: address.city,
          ...(address.state && { admin_area_1: address.state }),
          ...(address.postal && { postal_code: address.postal }),
          country_code: address.country,
        },
      } }),
    }],
    // Order-wide setting also applies to the SDK's eligible guest-card flow.
    application_context: { shipping_preference: address ? 'SET_PROVIDED_ADDRESS' : 'NO_SHIPPING' },
  }, `${row.public_id}-create`);
  if (!validPayPalId(remote.id)) {
    throw new Error('Unexpected PayPal order representation');
  }
  const saved = await env.DB.prepare(`UPDATE paypal_checkouts SET order_id = ?
    WHERE public_id = ? AND status = 'pending' AND expires_at > datetime('now')
      AND (order_id IS NULL OR order_id = ?)`)
    .bind(remote.id, row.public_id, remote.id).run();
  return saved.meta.changes ? remote.id : null;
}

export async function settleCapture(row: CheckoutRow, capture: PayPalCapture, origin: string, settings?: StoreSettings) {
  if (capture.status === 'PENDING') {
    await env.DB.prepare(`UPDATE paypal_checkouts SET capture_id = ?
      WHERE public_id = ? AND status = 'processing' AND (capture_id IS NULL OR capture_id = ?)`)
      .bind(capture.id, row.public_id, capture.id).run();
    return;
  }
  if (['DECLINED', 'DENIED', 'FAILED'].includes(capture.status)) {
    await closeCheckout(row, 'failed', 'processing');
    return;
  }
  if (!['COMPLETED','PARTIALLY_REFUNDED','REFUNDED'].includes(capture.status)) return;

  const db = env.DB;
  const providerSessionId = `paypal:${row.environment}:${row.order_id}`;
  const existing = await getOrderByProviderSessionId(db, providerSessionId);
  if (existing) {
    if (existing.provider_payment_id !== capture.id) throw new Error('Conflicting PayPal capture');
    if (row.environment === 'live') await deliverOrderNotifications(db, existing.id, origin, settings);
    return;
  }

  const accepted = await db.prepare(`UPDATE paypal_checkouts SET capture_id = ?
    WHERE public_id = ? AND status = 'processing' AND (capture_id IS NULL OR capture_id = ?)`)
    .bind(capture.id, row.public_id, capture.id).run();
  if (!accepted.meta.changes) {
    if ((await getOrderByProviderSessionId(db, providerSessionId))?.provider_payment_id === capture.id) return;
    throw new Error('PayPal capture has no matching checkout in progress');
  }
  const items = await getActiveReservationItems(db, row.public_id);
  if (!items) {
    if ((await getOrderByProviderSessionId(db, providerSessionId))?.provider_payment_id === capture.id) return;
    throw new Error('PayPal inventory reservation missing');
  }
  const snap = JSON.parse(row.snapshot) as CheckoutSnapshot;
  const id = await recordPaidOrder(db, {
    publicId: row.public_id, providerSessionId, providerPaymentId: capture.id,
    reservationId: row.public_id, reservationStatus: 'active', items,
    email: snap.fields.email, amountTotalCents: row.amount_cents, currency: row.currency.toLowerCase(),
    shippingCents: snap.shipping, shippingLabel: snap.fields.shipping || null,
    shippingAddress: snap.address ? { ...snap.address, phone: snap.fields.phone } : null,
    shippingWeightGrams: snap.address ? snap.weight : null, deliveryMethod: snap.address ? 'shipping' : null,
    paymentMethod: 'paypal', suppressNotifications: row.environment === 'sandbox',
  }, purgeStockProductCache);
  if (!id && !(await getOrderByProviderSessionId(db, providerSessionId))) {
    throw new Error('PayPal order settlement must be retried');
  }
  if (id && row.environment === 'live') await deliverOrderNotifications(db, id, origin, settings);
}

export async function reconcileCheckout(row: CheckoutRow, config: PayPalConfig, origin: string, settings?: StoreSettings,
  captureApproved = false) {
  if (row.merchant_id !== config.merchantId || !row.order_id ||
      (row.status !== 'pending' && row.status !== 'processing')) return;
  let order = await paypalRequest<PayPalOrder>(config, orderPath(row.order_id));
  if (!matchesOrder(order, row)) throw new Error('PayPal order amount, currency or merchant mismatch');

  if (order.status === 'VOIDED') {
    await closeCheckout(row, 'failed', row.status);
    return;
  }
  if (captureApproved && order.status === 'APPROVED' && !order.purchase_units?.[0]?.payments?.captures?.length) {
    const claimed = await env.DB.prepare(`UPDATE paypal_checkouts SET status = 'processing',
      processing_at = COALESCE(processing_at, datetime('now')), capture_lease_until = datetime('now', '+1 minute')
      WHERE public_id = ? AND (status = 'processing' OR (status = 'pending' AND expires_at > datetime('now')))
        AND capture_id IS NULL AND (capture_lease_until IS NULL OR capture_lease_until <= datetime('now')) AND EXISTS (
          SELECT 1 FROM checkout_reservations WHERE public_id = ? AND status = 'active'
        )`).bind(row.public_id, row.public_id).run();
    if (!claimed.meta.changes) return;
    try {
      await paypalRequest<PayPalOrder>(
        config, `${orderPath(row.order_id)}/capture`, {}, `${row.public_id}-capture`,
      );
    } catch (error) {
      if (error instanceof PayPalError && error.issue === 'INSTRUMENT_DECLINED') {
        await closeCheckout(row, 'failed', 'processing');
        return;
      }
      throw error;
    }
    order = await paypalRequest<PayPalOrder>(config, orderPath(row.order_id));
  }
  const capture = verifiedCapture(order, row);
  if (capture) {
    await settleCapture(row, capture, origin, settings);
  } else if (order.status === 'COMPLETED' || order.purchase_units?.[0]?.payments?.captures?.length) {
    throw new Error('PayPal capture amount, currency or merchant mismatch');
  }
}

export async function paymentResult(row: CheckoutRow) {
  const access = row.paid_at ? await getGuestAccess(env.DB, row.public_id) : null;
  return {
    status: row.status,
    orderId: row.order_id,
    ...(access && { confirmation: `/order/${access.access_token}` }),
  };
}

export async function sweepPayPalCheckouts(config: PayPalConfig | null, origin: string, allowCapture: boolean) {
  await env.DB.prepare(`UPDATE paypal_checkouts SET status = 'cancelled' WHERE public_id IN (
    SELECT public_id FROM paypal_checkouts WHERE status = 'pending' AND expires_at <= datetime('now') LIMIT 10
  )`).run();
  const { results } = await env.DB.prepare(`SELECT c.public_id FROM paypal_checkouts c
    JOIN checkout_reservations r ON r.public_id = c.public_id
    WHERE c.status IN ('cancelled','failed') AND r.status = 'active' LIMIT 10`).all<{ public_id: string }>();
  for (const row of results) {
    await markInventoryReservationTerminal(env.DB, row.public_id, 'expired', purgeStockProductCache);
  }
  if (!config) return;
  const processing = await env.DB.prepare(`SELECT * FROM paypal_checkouts WHERE environment = ? AND status = 'processing'
    AND processing_at < datetime('now', '-1 minute')
    ORDER BY COALESCE(reconciled_at, processing_at) LIMIT 3`)
    .bind(config.mode).all<CheckoutRow>();
  for (const row of processing.results) {
    await env.DB.prepare("UPDATE paypal_checkouts SET reconciled_at = datetime('now') WHERE public_id = ?")
      .bind(row.public_id).run();
    await reconcileCheckout(row, config, origin, undefined, allowCapture).catch(() => console.error('PayPal reconciliation needs review', row.public_id));
  }
}
