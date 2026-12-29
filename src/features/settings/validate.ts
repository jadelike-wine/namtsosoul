/**
 * Format checks for settings fields that used to save anything and only fail
 * at send/checkout time: Stripe key prefixes, email addresses, and the
 * OpenNode API URL. Pure and locale-aware, mirroring
 * `lightningConfigurationError` in availability.ts. Blank means "keep the
 * stored value / clear the field" at the call site, so blank is never an
 * error here.
 */

type Locale = 'en' | 'zh-CN';

/** Stripe secret keys are `sk_live_…` / `sk_test_…` (restricted keys `rk_…`). */
export function stripeSecretKeyError(value: string, locale: Locale = 'en'): string | null {
  if (!value) return null;
  if (/^(sk|rk)_(live|test)_[A-Za-z0-9]+$/.test(value)) return null;
  return locale === 'zh-CN'
    ? 'Stripe 密钥应以 sk_live_ 或 sk_test_ 开头，请核对后重新填写（本次未保存）。'
    : 'The Stripe secret key should start with sk_live_ or sk_test_. Check it and save again (nothing was saved).';
}

/** True when the supplied secret key is a test-mode key. */
export function isStripeTestKey(value: string): boolean {
  return /^(sk|rk)_test_/.test(value);
}

/** Stripe webhook signing secrets are `whsec_…`. */
export function stripeWebhookSecretError(value: string, locale: Locale = 'en'): string | null {
  if (!value) return null;
  if (/^whsec_[A-Za-z0-9]+$/.test(value)) return null;
  return locale === 'zh-CN'
    ? 'Stripe Webhook 签名密钥应以 whsec_ 开头，请核对后重新填写（本次未保存）。'
    : 'The Stripe webhook signing secret should start with whsec_. Check it and save again (nothing was saved).';
}

/**
 * Pragmatic email shape check for from/notify/reply-to fields. The provider
 * remains the authority; this only stops obviously broken values (missing
 * @, spaces, no dot in the domain) from being stored silently.
 */
export function emailFieldError(
  value: string,
  label: { en: string; zh: string },
  locale: Locale = 'en',
): string | null {
  if (!value) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return null;
  return locale === 'zh-CN'
    ? `${label.zh}格式不正确，请填写有效的邮箱地址（本次未保存）。`
    : `The ${label.en} is not a valid email address (nothing was saved).`;
}

/** OpenNode API URL: blank = live default; otherwise must be http(s). */
export function opennodeUrlError(value: string, locale: Locale = 'en'): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return null;
  } catch {
    // fall through to the error below
  }
  return locale === 'zh-CN'
    ? 'OpenNode API 地址应为有效的 http(s) 网址，留空表示生产环境（本次未保存）。'
    : 'The OpenNode API URL should be a valid http(s) URL, or blank for live (nothing was saved).';
}

/** Store name renders in header/email/manifest; bound it (blank = config default). */
export const STORE_NAME_MAX = 80;
export function storeNameError(value: string, locale: Locale = 'en'): string | null {
  if (value.trim().length <= STORE_NAME_MAX) return null;
  return locale === 'zh-CN'
    ? `商店名称不能超过 ${STORE_NAME_MAX} 个字符（本次未保存）。`
    : `The store name must be ${STORE_NAME_MAX} characters or fewer (nothing was saved).`;
}
