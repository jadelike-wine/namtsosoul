import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { constantTimeEqual, md5Hex } from './md5';

const reference = (value: string) => createHash('md5').update(value).digest('hex');

describe('md5Hex', () => {
  it('matches the RFC 1321 test vectors', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5Hex('a')).toBe('0cc175b9c0f1b6a831c399e269772661');
    expect(md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5Hex('message digest')).toBe('f96b697d7cb7938d525a2f31aaf161d0');
    expect(md5Hex('abcdefghijklmnopqrstuvwxyz')).toBe('c3fcd3d76192e4007dfb496cca67e13b');
    expect(md5Hex('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'))
      .toBe('d174ab98d277d9f5a5611c2c9f419d9f');
    expect(md5Hex('12345678901234567890123456789012345678901234567890123456789012345678901234567890'))
      .toBe('57edf4a22be3c955ac49da2e2107b67a');
  });

  it('hashes UTF-8 passwords and inputs around the padding boundaries', () => {
    for (const value of [
      '密码🔐 corrected horse battery staple',
      'x'.repeat(55),
      'x'.repeat(56),
      'x'.repeat(63),
      'x'.repeat(64),
      'x'.repeat(119),
    ]) {
      expect(md5Hex(value)).toBe(reference(value));
    }
  });

  it('hashes raw bytes', () => {
    const bytes = new Uint8Array([0, 1, 2, 255]);
    expect(md5Hex(bytes)).toBe(createHash('md5').update(bytes).digest('hex'));
  });
});

describe('constantTimeEqual', () => {
  it('accepts only equal values', () => {
    expect(constantTimeEqual('900150983cd24fb0d6963f7d28e17f72', '900150983cd24fb0d6963f7d28e17f72')).toBe(true);
    expect(constantTimeEqual('900150983cd24fb0d6963f7d28e17f72', '900150983cd24fb0d6963f7d28e17f73')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(true);
    expect(constantTimeEqual('', 'a')).toBe(false);
  });
});
