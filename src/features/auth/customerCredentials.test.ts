import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_PASSWORD_ALGO,
  hashCustomerPassword,
  verifyCustomerPasswordHash,
  validCustomerPassword,
} from './customerCredentials';

const PASSWORD = 'correct horse battery staple';
const md5 = (value: string) => createHash('md5').update(value).digest('hex');

describe('customer password credentials', () => {
  it('requires 6 to 128 characters including a letter and a number', () => {
    expect(validCustomerPassword('abc123')).toBe(true);
    expect(validCustomerPassword('ab123')).toBe(false);
    expect(validCustomerPassword('abcdef')).toBe(false);
    expect(validCustomerPassword('123456')).toBe(false);
    expect(validCustomerPassword('a1' + 'x'.repeat(127))).toBe(false);
  });
  it('stores MD5(password), a random salt, and the algorithm version', () => {
    const first = hashCustomerPassword(PASSWORD);
    const second = hashCustomerPassword(PASSWORD);
    expect(first.password_hash).toBe(md5(PASSWORD));
    expect(first.password_hash).toHaveLength(32);
    expect(first.password_salt).toMatch(/^[a-f0-9]{32}$/);
    expect(first.password_algo).toBe(CUSTOMER_PASSWORD_ALGO);
    expect(CUSTOMER_PASSWORD_ALGO).toBe('md5-1');
    expect(first.password_salt).not.toBe(second.password_salt);
    expect(first.password_hash).toBe(second.password_hash);
  });

  it('verifies the matching password and rejects a different one', () => {
    const stored = hashCustomerPassword(PASSWORD);
    expect(verifyCustomerPasswordHash(PASSWORD, stored)).toBe(true);
    expect(verifyCustomerPasswordHash('Correct horse battery staple', stored)).toBe(false);
    expect(verifyCustomerPasswordHash('', stored)).toBe(false);
  });

  it('rejects unknown, malformed, and unsupported stored credentials', () => {
    const stored = hashCustomerPassword(PASSWORD);
    expect(verifyCustomerPasswordHash(PASSWORD, null)).toBe(false);
    expect(verifyCustomerPasswordHash(PASSWORD, { ...stored, password_algo: 'scrypt-1' })).toBe(false);
    expect(verifyCustomerPasswordHash(PASSWORD, { ...stored, password_hash: 'not-md5' })).toBe(false);
    expect(verifyCustomerPasswordHash(PASSWORD, { ...stored, password_salt: '' })).toBe(false);
    expect(verifyCustomerPasswordHash(PASSWORD, { ...stored, password_hash: md5('other password') })).toBe(false);
  });
});
