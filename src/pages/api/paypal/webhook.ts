import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import {
  type PayPalMoney, type PayPalOrder, paypalConfig, paypalRequest, usdAmount, validPayPalId,
  verifiedCapture, verifyPayPalEvent,
} from '../../../features/payments/paypal/api';
import { getStoreSettings } from '../../../features/settings/db';
import { json } from '../../../features/payments/paypal/http';
import { type CheckoutRow, orderPath, settleCapture } from '../../../features/payments/paypal/orders';
import { applyRefundEvent, persistRefundEvent } from '../../../features/refunds/sync';

const supported = new Set([
  'PAYMENT.CAPTURE.COMPLETED', 'PAYMENT.CAPTURE.PENDING', 'PAYMENT.CAPTURE.DENIED',
  'PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED', 'PAYMENT.CAPTURE.DECLINED',
]);

interface Event {
  id: string;
  event_type: string;
  resource?: {
    id?: string;
    status?: string;
    amount?: PayPalMoney;
    supplementary_data?: { related_ids?: { order_id?: string; capture_id?: string } };
    seller_payable_breakdown?: { total_refunded_amount?: PayPalMoney };
    links?: { rel: string; href: string }[];
  };
}

function linkedCapture(resource: NonNullable<Event['resource']>) {
  const direct = resource.supplementary_data?.related_ids?.capture_id;
  if (validPayPalId(direct)) return direct;
  const link = resource.links?.find(({ rel }) => rel === 'up')?.href;
  return link?.match(/^https:\/\/api(?:-m)?\.(?:sandbox\.)?paypal\.com\/v2\/payments\/captures\/([A-Za-z0-9-]{1,64})$/)?.[1];
}

export const POST: APIRoute = async ({ request, url }) => {
  const settings = await getStoreSettings(env.DB);
  const config = paypalConfig(env, url.origin, settings.paypalCheckout, true);
  if (!config) return json({ error: 'PayPal webhook unavailable' }, 503);
  const raw = await request.text();
  if (raw.length > 65_536) return json({ error: 'Event too large' }, 413);
  let event: Event;
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid event' }, 400);
  }
  if (!event || !validPayPalId(event.id) || typeof event.event_type !== 'string') {
    return json({ error: 'Invalid event' }, 400);
  }
  try {
    if (!await verifyPayPalEvent(config, request.headers, event)) return json({ error: 'Invalid signature' }, 400);
    if (!supported.has(event.event_type)) return json({ received: true });
    const db = env.DB;
    if (await db.prepare('SELECT 1 FROM paypal_webhook_events WHERE environment = ? AND event_id = ?')
      .bind(config.mode, event.id).first()) return json({ received: true });

    const resource = event.resource;
    if (!resource) return json({ error: 'Missing event resource' }, 400);
    const refund = event.event_type === 'PAYMENT.CAPTURE.REFUNDED';
    const reversed = event.event_type === 'PAYMENT.CAPTURE.REVERSED';
    const orderId = resource.supplementary_data?.related_ids?.order_id;
    const captureId = (refund || reversed ? linkedCapture(resource) : undefined) ?? resource.id;
    if (!validPayPalId(captureId)) return json({ error: 'Invalid capture ID' }, 400);
    const row = await db.prepare(`SELECT * FROM paypal_checkouts WHERE environment = ? AND merchant_id = ?
      AND (order_id = ? OR capture_id = ?) LIMIT 1`)
      .bind(config.mode, config.merchantId, validPayPalId(orderId) ? orderId : null, captureId)
      .first<CheckoutRow>();
    if (!row?.order_id) {
      // The event may have beaten capture persistence, especially for refunds.
      return json({ error: 'Awaiting local order mapping' }, 503);
    }
    if ((orderId && row.order_id !== orderId) || (row.capture_id && row.capture_id !== captureId)) {
      return json({ error: 'Mismatched capture' }, 409);
    }

    if (refund) {
      const amount = usdAmount(resource.seller_payable_breakdown?.total_refunded_amount);
      if (resource.status !== 'COMPLETED' || amount === null || amount <= 0 || amount > row.amount_cents) {
        return json({ error: 'Unconfirmed refund total' }, 409);
      }
      if (!row.paid_at) return json({ error: 'Awaiting settlement' }, 503);
      if (row.status !== 'reversed') {
        const input = {
          eventId: `paypal:${config.mode}:${event.id}`, providerPaymentId: captureId,
          cumulativeRefundedCents: amount, currency: 'usd',
        };
        await persistRefundEvent(db, 'paypal', input);
        const applied = await applyRefundEvent(db, 'paypal', input);
        if (applied.status === 'unmatched') return json({ error: 'Awaiting refund reconciliation' }, 503);
        if (applied.status === 'processed' || applied.status === 'no_change') {
          await db.prepare(`UPDATE paypal_checkouts SET refunded_at = COALESCE(refunded_at, datetime('now')),
            status = CASE WHEN ? = amount_cents THEN 'refunded' ELSE 'partially_refunded' END
            WHERE public_id = ? AND status IN ('paid','partially_refunded')`)
            .bind(amount, row.public_id).run();
          await db.prepare(`UPDATE orders SET status = 'reversed'
            WHERE public_id = ? AND EXISTS (SELECT 1 FROM paypal_checkouts
              WHERE public_id = orders.public_id AND status = 'reversed')`).bind(row.public_id).run();
        }
      }
    } else if (reversed) {
      if (usdAmount(resource.amount) !== row.amount_cents || !row.paid_at) {
        return json({ error: 'Awaiting reversal reconciliation' }, 503);
      }
      await db.batch([
        db.prepare("UPDATE paypal_checkouts SET status = 'reversed' WHERE public_id = ?").bind(row.public_id),
        db.prepare("UPDATE orders SET status = 'reversed' WHERE public_id = ? AND payment_method = 'paypal'").bind(row.public_id),
      ]);
    } else if (!row.paid_at) {
      // The signed event is a reconciliation signal. Read Orders v2 to check
      // the complete purchase unit, expected merchant, currency and amount.
      const order = await paypalRequest<PayPalOrder>(config, orderPath(row.order_id));
      const capture = verifiedCapture(order, row);
      if (!capture || capture.id !== captureId) return json({ error: 'Capture could not be confirmed' }, 503);
      await settleCapture(row, capture, url.origin, settings);
      if (capture.status === 'PENDING' && event.event_type !== 'PAYMENT.CAPTURE.PENDING') {
        return json({ error: 'Awaiting final capture state' }, 503);
      }
    }
    await db.prepare(`INSERT OR IGNORE INTO paypal_webhook_events (environment, event_id, event_type)
      VALUES (?, ?, ?)`).bind(config.mode, event.id, event.event_type).run();
    return json({ received: true });
  } catch {
    console.error('PayPal webhook needs reconciliation', event.id);
    return json({ error: 'Retry webhook delivery' }, 503);
  }
};
