import { describe, expect, it } from 'vitest';
import { redirectStoreHost } from './redirectStoreHost';

describe('redirectStoreHost', () => {
  it('permanently redirects www requests without losing the path or query', () => {
    const response = redirectStoreHost(new Request('https://www.kailashorigin.com/cart?from=shop', { method: 'POST' }));
    expect(response?.status).toBe(308);
    expect(response?.headers.get('location')).toBe('https://kailashorigin.com/cart?from=shop');
  });

  it('leaves the primary host alone', () => {
    expect(redirectStoreHost(new Request('https://kailashorigin.com/'))).toBeUndefined();
  });
});
