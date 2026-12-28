import { describe, expect, it } from 'vitest';
import { countryName, countryOptions } from './countries';

describe('country labels', () => {
  it('localizes display names while keeping the same codes and order', () => {
    expect(countryName('CN', 'zh-CN')).toBe('中国');
    expect(countryName('US')).toBe('United States');
    expect(countryOptions('zh-CN').map(({ code }) => code)).toEqual(countryOptions().map(({ code }) => code));
  });
});

import { POSTAL_FORMATS, POSTAL_REQUIRED, REGION_REQUIRED } from './countries';

describe('address field requirements', () => {
  it('requires region/postal only where the address format uses them', () => {
    expect(REGION_REQUIRED).toContain('US');
    expect(POSTAL_REQUIRED).toContain('US');
    // Hong Kong addresses have no postal code; forcing one blocks delivery.
    expect(POSTAL_REQUIRED).not.toContain('HK');
    expect(REGION_REQUIRED).not.toContain('HK');
  });

  it('validates postal formats only for unambiguous destinations', () => {
    expect(POSTAL_FORMATS.US.test('10001')).toBe(true);
    expect(POSTAL_FORMATS.US.test('1000')).toBe(false);
    expect(POSTAL_FORMATS.CA.test('K1A 0B1')).toBe(true);
    expect(POSTAL_FORMATS.JP).toBeDefined();
    expect(POSTAL_FORMATS.CN).toBeUndefined();
  });
});
