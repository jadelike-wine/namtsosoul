import type { StoreSettings } from './db';

export interface RuntimeCapabilities {
  vault: boolean;
  authSecret: boolean;
  images: boolean;
  emailBinding: boolean;
  ai: boolean;
  vectorize: boolean;
}

export interface SettingAvailability {
  available: boolean;
  reason?: string;
}

const hasSecret = (settings: StoreSettings, caps: RuntimeCapabilities, name: string): boolean =>
  caps.vault && settings.configuredSecrets.includes(name);

export function stripeConfigured(
  settings: StoreSettings,
  caps: RuntimeCapabilities,
): boolean {
  return (
    hasSecret(settings, caps, 'stripe_secret_key') &&
    hasSecret(settings, caps, 'stripe_webhook_secret')
  );
}

export function emailConfigured(
  settings: StoreSettings,
  caps: RuntimeCapabilities,
): boolean {
  if (!settings.emailEnabled) return false;
  return settings.emailProvider === 'cloudflare'
    ? caps.emailBinding
    : hasSecret(settings, caps, 'resend_api_key');
}

/**
 * Whether the storefront should show the account entry, derived purely from
 * settings middleware already loaded plus binding presence — no vault read.
 * Mirrors customerAuthEmail's gate (accounts on + AUTH_SECRET + a configured
 * email provider) without decrypting the Resend key on every page render;
 * actually sending a code still resolves the provider at that point.
 */
export function accountsAvailable(
  settings: StoreSettings,
  caps: RuntimeCapabilities,
  configDefault: boolean,
): boolean {
  const enabled = settings.accountsEnabled ?? configDefault;
  return enabled && caps.authSecret && emailConfigured(settings, caps);
}

export function featureAvailability(
  key: string,
  settings: StoreSettings,
  caps: RuntimeCapabilities,
): SettingAvailability {
  if (key === 'discounts_enabled' || key === 'tax_enabled') {
    return stripeConfigured(settings, caps)
      ? { available: true }
      : { available: false, reason: 'Unavailable until Stripe is configured' };
  }
  if (key === 'accounts_enabled') {
    if (!caps.authSecret) {
      return { available: false, reason: 'Unavailable until AUTH_SECRET is set' };
    }
    if (!emailConfigured(settings, caps)) {
      return { available: false, reason: 'Unavailable until email is enabled and configured' };
    }
  }
  if (key === 'image_optimize' && !caps.images) {
    return { available: false, reason: 'Unavailable until the IMAGES binding is added' };
  }
  return { available: true };
}

export function semanticSearchAvailable(caps: RuntimeCapabilities): boolean {
  return caps.ai && caps.vectorize;
}

export function lightningConfigurationError(
  backend: 'lnbits' | 'phoenixd',
  url: string,
  hasCredential: boolean,
  locale: 'en' | 'zh-CN' = 'en',
): string | null {
  const label = backend === 'lnbits' ? 'LNbits' : 'phoenixd';
  if (!url) return locale === 'zh-CN' ? `请填写 ${label} 地址。` : `Add the ${label} URL.`;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return locale === 'zh-CN' ? `请输入有效的 ${label} HTTP(S) 地址。` : `Enter a valid HTTP(S) URL for ${label}.`;
    }
  } catch {
    return locale === 'zh-CN' ? `请输入有效的 ${label} HTTP(S) 地址。` : `Enter a valid HTTP(S) URL for ${label}.`;
  }
  if (!hasCredential) {
    return backend === 'lnbits'
      ? (locale === 'zh-CN' ? '请填写 LNbits 发票读取密钥。' : 'Add the LNbits invoice/read key.')
      : (locale === 'zh-CN' ? '请填写 phoenixd 密码。' : 'Add the phoenixd password.');
  }
  return null;
}

export function turnstileConfigured(
  settings: StoreSettings,
  caps: RuntimeCapabilities,
): boolean {
  return (
    caps.vault &&
    !!settings.turnstileSiteKey &&
    settings.configuredSecrets.includes('turnstile_secret_key')
  );
}
