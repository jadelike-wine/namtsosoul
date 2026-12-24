import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { getStoreSettings } from '../../settings/db';
import { paypalConfig, PayPalError } from './api';
import { loadCheckout, readFields, sessionId, snapshotCheckout } from './checkout';
import {
  checkoutForSession, closeCheckout, createPayPalOrder, paymentResult, reconcileCheckout, startCheckout,
} from './orders';

export function json(data: object, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'private, no-store' } });
}

export function sameOrigin(request: Request, url: URL) {
  return request.headers.get('origin') === url.origin;
}

export const quote: APIRoute = async ({ request, url, cookies }) => {
  if (!sameOrigin(request, url)) return json({ error: 'Forbidden' }, 403);
  const form = await request.formData().catch(() => null);
  if (!form) return json({ error: 'Invalid destination' }, 400);
  const { country } = readFields(form);
  const checkout = await loadCheckout(env.DB, cookies, await getStoreSettings(env.DB));
  return json({ options: checkout.optionsFor(country), subtotal: checkout.subtotalCents });
};

export function checkoutAction(action: 'create' | 'capture' | 'cancel'): APIRoute {
  return async ({ request, url, cookies }) => {
    if (!sameOrigin(request, url)) return json({ error: 'Forbidden' }, 403);
    const settings = await getStoreSettings(env.DB);
    const active = paypalConfig(env, url.origin, settings.paypalCheckout);
    const config = active ?? (action !== 'create'
      ? paypalConfig(env, url.origin, settings.paypalCheckout, true)
      : null);
    if (!config) return json({ error: 'PayPal checkout is currently unavailable.' }, 503);
    const session = sessionId(cookies);
    if (!session) return json({ error: 'Reload checkout to start a new payment session.' }, 403);
    const form = await request.formData().catch(() => null);
    if (!form) return json({ error: 'Invalid checkout request.' }, 400);
    try {
      let row = await checkoutForSession(session, config);
      if (row && row.merchant_id !== config.merchantId) return json({ error: 'PayPal configuration changed.' }, 409);
      if (action === 'create') {
        if (row?.status === 'processing' || row?.paid_at) return json(await paymentResult(row));
        const fields = readFields(form);
        if (row) {
          const saved = JSON.parse(row.snapshot);
          if (JSON.stringify(fields) !== JSON.stringify(saved.fields)) {
            return json({ error: 'Checkout details changed. Cancel the existing payment before starting again.' }, 409);
          }
        } else {
          const checkout = await loadCheckout(env.DB, cookies, settings);
          const snapshot = snapshotCheckout(checkout, fields, settings);
          if (typeof snapshot === 'string') return json({ error: snapshot }, 422);
          row = await startCheckout(session, config, snapshot);
          if (row && row.snapshot !== JSON.stringify(snapshot)) {
            return json({ error: 'A different payment is already open. Check its status before continuing.' }, 409);
          }
        }
        if (!row || row.status !== 'pending') return json({ error: 'Check your current payment status.' }, 409);
        const orderId = await createPayPalOrder(row, config);
        return orderId
          ? json({ orderId, status: 'pending' })
          : json({ error: 'Checkout expired or stock is unavailable. Please review your cart.' }, 409);
      }
      const supplied = form.get('orderId');
      if (!row) return supplied ? json({ error: 'This payment does not belong to your checkout.' }, 409) : json({ status: 'cancelled' });
      if (supplied && supplied !== row.order_id) return json({ error: 'This payment does not belong to your checkout.' }, 409);
      if (action === 'cancel') {
        if (row.status === 'pending' && await closeCheckout(row, 'cancelled', 'pending')) {
          return json({ status: 'cancelled' });
        }
      } else {
        await reconcileCheckout(row, config, url.origin, settings, Boolean(active));
      }
      row = await checkoutForSession(session, config);
      return json(row ? await paymentResult(row) : { status: action === 'cancel' ? 'cancelled' : 'failed' });
    } catch (error) {
      console.error('PayPal checkout request needs review', action, error instanceof PayPalError ? error.status : 'internal');
      return json({ error: 'We could not confirm the payment. Check its status before trying again.' }, 503);
    }
  };
}
