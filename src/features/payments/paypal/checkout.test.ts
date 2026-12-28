import { describe, expect, it } from 'vitest';
import { addressError, type CheckoutFields } from './checkout';

const fields = (over: Partial<CheckoutFields> = {}): CheckoutFields => ({
  email: 'buyer@example.com', first: 'Ada', last: 'Lovelace', country: 'US',
  line1: '1 Main St', line2: '', city: 'New York', state: 'NY', postal: '10001',
  phone: '+1 212 555 0100', shipping: 'Standard', note: '', ...over,
});

describe('checkout address validation', () => {
  it('accepts a complete US address and rejects a malformed ZIP', () => {
    expect(addressError(fields(), true)).toBeNull();
    expect(addressError(fields({ postal: '1000' }), true)).toMatch(/postal code/);
  });

  it('does not require a postal code for destinations without one', () => {
    expect(addressError(fields({ country: 'HK', state: '', postal: '' }), true)).toBeNull();
  });

  it('localizes errors for the Chinese checkout', () => {
    expect(addressError(fields({ email: 'nope' }), true, true)).toBe('请输入有效的电子邮箱。');
    expect(addressError(fields({ postal: '1000' }), true, true)).toContain('邮政编码');
  });
});
