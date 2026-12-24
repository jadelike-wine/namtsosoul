import type { PayPalSettings } from './settings';

export type PayPalMode = 'sandbox' | 'live';

export interface PayPalBindings {
  PAYPAL_ENABLED?: string;
  PAYPAL_MODE?: string;
  PAYPAL_SANDBOX_ISOLATED?: string;
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYPAL_WEBHOOK_ID?: string;
  PAYPAL_MERCHANT_ID?: string;
  CANONICAL_ORIGIN?: string;
}

export interface PayPalConfig {
  mode: PayPalMode;
  clientId: string;
  secret: string;
  merchantId: string;
  webhookId: string;
  api: string;
}

export function effectivePayPalSettings(bindings: PayPalBindings, saved?: PayPalSettings): PayPalSettings {
  return saved ?? {
    enabled: bindings.PAYPAL_ENABLED === 'true',
    mode: bindings.PAYPAL_MODE === 'sandbox' && bindings.PAYPAL_SANDBOX_ISOLATED === 'true' ? 'sandbox' : 'live',
    clientId: bindings.PAYPAL_CLIENT_ID ?? '',
    merchantId: bindings.PAYPAL_MERCHANT_ID ?? '',
    webhookId: bindings.PAYPAL_WEBHOOK_ID ?? '',
  };
}

export function sandboxAllowed(bindings: PayPalBindings, origin: string): boolean {
  return bindings.PAYPAL_SANDBOX_ISOLATED === 'true' &&
    ![origin, bindings.CANONICAL_ORIGIN].some((url) => url && /^https?:\/\/(www\.)?kailashorigin\.com(?::|\/|$)/i.test(url));
}

export function paypalConfig(
  bindings: PayPalBindings, origin: string, saved?: PayPalSettings, reconcileOnly = false,
): PayPalConfig | null {
  const settings = effectivePayPalSettings(bindings, saved);
  const { mode, clientId, merchantId, webhookId } = settings;
  const secret = bindings.PAYPAL_CLIENT_SECRET;
  // A legacy Worker with env credentials must declare its environment explicitly.
  if (!saved && bindings.PAYPAL_MODE !== mode) return null;
  if ((!settings.enabled && !reconcileOnly) || !clientId || !secret || !merchantId || !webhookId) return null;
  if (mode === 'sandbox' && !sandboxAllowed(bindings, origin)) return null;
  if (mode === 'live' && bindings.PAYPAL_SANDBOX_ISOLATED === 'true') return null;
  return {
    mode, clientId, secret, merchantId, webhookId,
    api: mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com',
  };
}

export async function checkPayPalCredentials(config: PayPalConfig, webhookUrl: string): Promise<boolean> {
  const webhook = await paypalRequest<{ url: string; event_types?: { name: string }[] }>(
    config, `/v1/notifications/webhooks/${encodeURIComponent(config.webhookId)}`,
  );
  const events = new Set(webhook.event_types?.map(({ name }) => name));
  const required = ['COMPLETED', 'PENDING', 'REFUNDED', 'REVERSED'];
  return webhook.url === webhookUrl &&
    (events.has('*') || (required.every((type) => events.has(`PAYMENT.CAPTURE.${type}`)) &&
      (events.has('PAYMENT.CAPTURE.DENIED') || events.has('PAYMENT.CAPTURE.DECLINED'))));
}

interface Token { access_token: string; expires_in: number }

export class PayPalError extends Error {
  constructor(readonly status: number, readonly issue?: string) {
    super(`PayPal request failed (HTTP ${status})`);
  }
}

const tokens = new Map<string, { value: string; expires: number }>();

async function accessToken(config: PayPalConfig): Promise<string> {
  const key = `${config.api}:${config.clientId}`;
  const cached = tokens.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;
  const response = await fetch(`${config.api}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${config.clientId}:${config.secret}`)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new PayPalError(response.status);
  const token = await response.json<Token>();
  tokens.set(key, { value: token.access_token, expires: Date.now() + (token.expires_in - 60) * 1000 });
  return token.access_token;
}

export async function paypalRequest<T>(config: PayPalConfig, path: string, body?: object, requestId?: string): Promise<T> {
  const token = await accessToken(config);
  const response = await fetch(config.api + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(requestId ? { 'PayPal-Request-Id': requestId } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    if (response.status === 401) tokens.delete(`${config.api}:${config.clientId}`);
    const details = await response.json<{ details?: { issue?: string }[] }>().catch(() => null);
    throw new PayPalError(response.status, details?.details?.[0]?.issue);
  }
  return response.json<T>();
}

export interface PayPalMoney { currency_code: string; value: string }

export interface PayPalCapture {
  id: string;
  status: string;
  amount: PayPalMoney;
  final_capture?: boolean;
}

export interface PayPalOrder {
  id: string;
  status: string;
  intent?: string;
  purchase_units?: {
    reference_id: string;
    payee?: { merchant_id?: string };
    amount?: PayPalMoney;
    payments?: { captures?: PayPalCapture[] };
  }[];
}

export function usdAmount(amount: PayPalMoney | undefined): number | null {
  if (amount?.currency_code !== 'USD' || typeof amount.value !== 'string' ||
    !/^\d{1,8}(\.\d{1,2})?$/.test(amount.value)) return null;
  const [whole, fraction = ''] = amount.value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function matchesOrder(order: PayPalOrder, expected: {
  public_id: string; order_id: string | null; merchant_id: string; amount_cents: number;
}): boolean {
  const unit = order.purchase_units?.[0];
  return order.id === expected.order_id && order.intent === 'CAPTURE' &&
    order.purchase_units?.length === 1 && unit?.reference_id === expected.public_id &&
    unit.payee?.merchant_id === expected.merchant_id && usdAmount(unit.amount) === expected.amount_cents;
}

export function verifiedCapture(order: PayPalOrder, expected: Parameters<typeof matchesOrder>[1]): PayPalCapture | null {
  if (!matchesOrder(order, expected)) return null;
  const captures = order.purchase_units?.[0]?.payments?.captures;
  const capture = captures?.[0];
  if (captures?.length !== 1 || !capture || !validPayPalId(capture.id) ||
    capture.final_capture !== true || usdAmount(capture.amount) !== expected.amount_cents) return null;
  if (capture.status === 'COMPLETED' && order.status !== 'COMPLETED') return null;
  return capture;
}

export const validPayPalId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(id);

export async function verifyPayPalEvent(config: PayPalConfig, headers: Headers, event: object): Promise<boolean> {
  const names = {
    auth_algo: 'paypal-auth-algo', cert_url: 'paypal-cert-url',
    transmission_id: 'paypal-transmission-id', transmission_sig: 'paypal-transmission-sig',
    transmission_time: 'paypal-transmission-time',
  };
  const fields = Object.fromEntries(Object.entries(names).map(([key, name]) => [key, headers.get(name)]));
  if (Object.values(fields).some((value) => !value)) return false;
  const result = await paypalRequest<{ verification_status: string }>(
    config, '/v1/notifications/verify-webhook-signature',
    { ...fields, webhook_id: config.webhookId, webhook_event: event },
  );
  return result.verification_status === 'SUCCESS';
}
