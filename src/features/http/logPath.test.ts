import { describe, expect, it } from 'vitest';
import { maskLogPath } from './logPath';

describe('maskLogPath', () => {
  it('masks token-addressed order and payment segments', () => {
    expect(maskLogPath('/order/abc123token')).toBe('/order/[redacted]');
    expect(maskLogPath('/pay/AbC123xYz')).toBe('/pay/[redacted]');
    expect(maskLogPath('/order/abc123token/')).toBe('/order/[redacted]/');
  });

  it('masks UUIDs and long hex/token segments anywhere', () => {
    expect(maskLogPath('/images/deliverables/00000000-0000-4000-8000-000000000000/book.pdf')).toBe(
      '/images/deliverables/[redacted]/book.pdf',
    );
    expect(maskLogPath('/images/media/0123456789abcdef0123456789abcdef.webp')).toBe(
      '/images/media/0123456789abcdef0123456789abcdef.webp',
    );
    expect(maskLogPath(`/x/${'a'.repeat(32)}`)).toBe('/x/[redacted]');
    expect(maskLogPath(`/x/${'Ab3'.repeat(15)}`)).toBe('/x/[redacted]');
  });

  it('keeps ordinary slugs and routes readable', () => {
    expect(maskLogPath('/products/fortune-harmony-handwoven-six-syllable-mantra-bracelet')).toBe(
      '/products/fortune-harmony-handwoven-six-syllable-mantra-bracelet',
    );
    expect(maskLogPath('/api/products')).toBe('/api/products');
    expect(maskLogPath('/')).toBe('/');
    expect(maskLogPath('/dev-login')).toBe('/dev-login');
  });
});
