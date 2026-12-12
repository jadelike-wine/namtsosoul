import { describe, expect, it } from 'vitest';
import { isBraceletCategory, isCustomSizeVariant, parseCustomSize, parseEncodedSize, parseSizeTemplate, sizeLabels } from './braceletSize';
describe('bracelet sizing', () => {
  it('identifies bracelet categories and explicit custom options', () => {
    expect(isBraceletCategory({ name: '手链', slug: 'jewelry' })).toBe(true);
    expect(isBraceletCategory({ name: 'Necklaces', slug: 'necklaces' })).toBe(false);
    expect(isCustomSizeVariant({ size_kind: 2 })).toBe(true);
    expect(isCustomSizeVariant({ size_kind: 0 })).toBe(false);
  });
  it('validates and canonicalizes measurements', () => {
    expect(parseCustomSize(' 15.50 ', 'cm')).toBe('15.5cm');
    expect(parseCustomSize('6.5', 'in')).toBe('6.5in');
    expect(parseEncodedSize('6.5in')).toBe('6.5in');
    for (const value of ['', '-1', '0', '999', '1e2', '15.123']) expect(parseCustomSize(value, 'cm')).toBeNull();
    expect(parseEncodedSize('6.5in<script>')).toBeNull();
  });
  it('converts the merchant edited inch range', () => {
    expect(sizeLabels('S 7-8 in')).toEqual({ inch: 'S 7-8 in', cm: 'S 17.8-20.3 cm' });
    expect(sizeLabels('Adjustable')).toBeNull();
  });
  it('accepts a bounded, editable category preset with at most one custom option', () => {
    expect(parseSizeTemplate('S 7-8 in\ncustom:Made to measure')).toEqual([
      { label: 'S 7-8 in', sizeKind: 1 }, { label: 'Made to measure', sizeKind: 2 },
    ]);
    expect(parseSizeTemplate('custom:A\ncustom:B')).toBeNull();
    expect(parseSizeTemplate('S 7-8 in\nS 7-8 in')).toBeNull();
    expect(parseSizeTemplate('S 7-8 cm')).toBeNull();
  });
});
