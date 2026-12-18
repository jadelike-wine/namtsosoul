import { describe, expect, it } from 'vitest';
import { getConfig } from '../../src/config';

describe('store brand defaults', () => {
  it('uses kailashorigin for the build-time store name and email sender fallback', () => {
    const config = getConfig();

    expect(config.storeName).toBe('kailashorigin');
    expect(config.email.fromName).toBe('kailashorigin');
  });
});
