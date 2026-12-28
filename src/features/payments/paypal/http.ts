import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { getStoreSettings } from '../../settings/db';
import { localeFromCookie } from '../../i18n/locale';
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
    const zh = localeFromCookie(cookies.get('locale')?.value) === 'zh-CN';
    const tr = (en: string, cn: string) => (zh ? cn : en);
    if (!sameOrigin(request, url)) return json({ error: 'Forbidden' }, 403);
    const settings = await getStoreSettings(env.DB);
    const active = paypalConfig(env, url.origin, settings.paypalCheckout);
    const config = active ?? (action !== 'create'
      ? paypalConfig(env, url.origin, settings.paypalCheckout, true)
      : null);
    if (!config) return json({ error: tr('PayPal checkout is currently unavailable.', 'PayPal 结账目前不可用。') }, 503);
    const session = sessionId(cookies);
    if (!session) return json({ error: tr('Reload checkout to start a new payment session.', '请刷新结账页以开始新的支付会话。') }, 403);
    const form = await request.formData().catch(() => null);
    if (!form) return json({ error: tr('Invalid checkout request.', '结账请求无效。') }, 400);
    try {
      let row = await checkoutForSession(session, config);
      if (row && row.merchant_id !== config.merchantId) return json({ error: tr('PayPal configuration changed.', 'PayPal 配置已变更。') }, 409);
      if (action === 'create') {
        if (row?.status === 'processing' || row?.paid_at) return json(await paymentResult(row));
        const fields = readFields(form);
        if (row) {
          const saved = JSON.parse(row.snapshot);
          if (JSON.stringify(fields) !== JSON.stringify(saved.fields)) {
            return json({ error: tr('Checkout details changed. Cancel the existing payment before starting again.', '结账信息已变更，请先取消现有支付再重新开始。') }, 409);
          }
        } else {
          const checkout = await loadCheckout(env.DB, cookies, settings);
          const snapshot = snapshotCheckout(checkout, fields, settings, zh);
          if (typeof snapshot === 'string') return json({ error: snapshot }, 422);
          row = await startCheckout(session, config, snapshot);
          if (row && row.snapshot !== JSON.stringify(snapshot)) {
            return json({ error: tr('A different payment is already open. Check its status before continuing.', '已有另一笔支付进行中，请先确认其状态。') }, 409);
          }
        }
        if (!row || row.status !== 'pending') return json({ error: tr('Check your current payment status.', '请确认当前支付状态。') }, 409);
        const orderId = await createPayPalOrder(row, config);
        return orderId
          ? json({ orderId, status: 'pending' })
          : json({ error: tr('Checkout expired or stock is unavailable. Please review your cart.', '结账已过期或库存不足，请检查购物车。') }, 409);
      }
      const supplied = form.get('orderId');
      if (!row) return supplied ? json({ error: tr('This payment does not belong to your checkout.', '此支付不属于您的结账会话。') }, 409) : json({ status: 'cancelled' });
      if (supplied && supplied !== row.order_id) return json({ error: tr('This payment does not belong to your checkout.', '此支付不属于您的结账会话。') }, 409);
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
      return json({ error: tr('We could not confirm the payment. Check its status before trying again.', '无法确认支付结果，请先查询状态再重试。') }, 503);
    }
  };
}
