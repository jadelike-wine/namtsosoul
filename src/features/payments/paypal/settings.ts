export interface PayPalSettings {
  enabled: boolean;
  mode: 'sandbox' | 'live';
  clientId: string;
  merchantId: string;
  webhookId: string;
}

export function paypalSettingsFromForm(form: FormData): PayPalSettings | null {
  const mode = form.get('paypal_mode');
  const field = (key: string) => {
    const value = form.get(key);
    return typeof value === 'string' ? value.trim() : '';
  };
  if (mode !== 'sandbox' && mode !== 'live') return null;
  const settings = {
    enabled: form.get('paypal_enabled') === '1',
    mode,
    clientId: field('paypal_client_id'),
    merchantId: field('paypal_merchant_id'),
    webhookId: field('paypal_webhook_id'),
  } satisfies PayPalSettings;
  return validFields(settings) ? settings : null;
}

function validFields(settings: PayPalSettings): boolean {
  return [settings.clientId, settings.merchantId, settings.webhookId].every(
    (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{0,160}$/.test(value),
  );
}

export function parsePayPalSettings(raw: string | undefined): PayPalSettings | null {
  if (!raw) return null;
  try {
    const settings: PayPalSettings = JSON.parse(raw);
    if (typeof settings?.enabled !== 'boolean' || (settings.mode !== 'sandbox' && settings.mode !== 'live') ||
      !validFields(settings)) return null;
    return {
      enabled: settings.enabled,
      mode: settings.mode,
      clientId: settings.clientId,
      merchantId: settings.merchantId,
      webhookId: settings.webhookId,
    };
  } catch {
    return null;
  }
}
