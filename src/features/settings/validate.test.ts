import { describe, expect, it } from 'vitest';
import {
  emailFieldError,
  isStripeTestKey,
  opennodeUrlError,
  stripeSecretKeyError,
  storeNameError,
  STORE_NAME_MAX,
  stripeWebhookSecretError,
} from './validate';

describe('stripeSecretKeyError', () => {
  it('accepts live/test/restricted keys and blank (keep stored)', () => {
    expect(stripeSecretKeyError('sk_live_abc123')).toBeNull();
    expect(stripeSecretKeyError('sk_test_abc123')).toBeNull();
    expect(stripeSecretKeyError('rk_live_abc123')).toBeNull();
    expect(stripeSecretKeyError('')).toBeNull();
  });
  it('rejects publishable keys and junk, bilingually', () => {
    expect(stripeSecretKeyError('pk_live_abc123')).toContain('sk_live_');
    expect(stripeSecretKeyError('not-a-key', 'zh-CN')).toContain('未保存');
  });
  it('flags test keys', () => {
    expect(isStripeTestKey('sk_test_abc123')).toBe(true);
    expect(isStripeTestKey('sk_live_abc123')).toBe(false);
  });
});

describe('stripeWebhookSecretError', () => {
  it('accepts whsec_ and blank, rejects others', () => {
    expect(stripeWebhookSecretError('whsec_abc123')).toBeNull();
    expect(stripeWebhookSecretError('')).toBeNull();
    expect(stripeWebhookSecretError('sk_live_abc123')).toContain('whsec_');
  });
});

describe('emailFieldError', () => {
  const label = { en: 'sender address', zh: '发件地址' };
  it('accepts normal addresses and blank', () => {
    expect(emailFieldError('shop@example.com', label)).toBeNull();
    expect(emailFieldError('', label)).toBeNull();
  });
  it('rejects missing @, spaces, and dotless domains', () => {
    expect(emailFieldError('shop.example.com', label)).toContain('sender address');
    expect(emailFieldError('a b@example.com', label, 'zh-CN')).toContain('发件地址');
    expect(emailFieldError('shop@localhost', label)).not.toBeNull();
  });
});

describe('opennodeUrlError', () => {
  it('accepts blank (live) and http(s) URLs', () => {
    expect(opennodeUrlError('')).toBeNull();
    expect(opennodeUrlError('https://dev-api.opennode.com')).toBeNull();
  });
  it('rejects non-URLs and other schemes', () => {
    expect(opennodeUrlError('dev-api.opennode.com')).toContain('OpenNode');
    expect(opennodeUrlError('ftp://example.com', 'zh-CN')).toContain('未保存');
  });
});

describe('storeNameError', () => {
  it('accepts blank and names up to the bound, rejects longer bilingually', () => {
    expect(storeNameError('')).toBeNull();
    expect(storeNameError('x'.repeat(STORE_NAME_MAX))).toBeNull();
    expect(storeNameError('x'.repeat(STORE_NAME_MAX + 1))).toContain(String(STORE_NAME_MAX));
    expect(storeNameError('x'.repeat(STORE_NAME_MAX + 1), 'zh-CN')).toContain('商店名称');
  });
});
