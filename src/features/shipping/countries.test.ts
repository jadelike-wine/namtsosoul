import { describe, expect, it } from 'vitest';
import { countryName, countryOptions } from './countries';

describe('country labels', () => {
  it('localizes display names while keeping the same codes and order', () => {
    expect(countryName('CN', 'zh-CN')).toBe('中国');
    expect(countryName('US')).toBe('United States');
    expect(countryOptions('zh-CN').map(({ code }) => code)).toEqual(countryOptions().map(({ code }) => code));
  });
});
