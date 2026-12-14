import { describe, expect, it } from 'vitest';
import { isBraceletCategory, isCustomSizeVariant, parseCustomSize, parseCustomSizeField, parseEncodedSize, parseSizeTemplate, sizeLabels } from './braceletSize';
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
  it('reads the measurement from either the size field or an encoded value', () => {
    // The product page submits an amount plus an explicit unit.
    expect(parseCustomSizeField('16.5', 'cm')).toBe('16.5cm');
    expect(parseCustomSizeField('6.5', 'in')).toBe('6.5in');
    // A step that re-sends an already-encoded value needs no unit.
    expect(parseCustomSizeField('16.5cm', undefined)).toBe('16.5cm');
    expect(parseCustomSizeField('6.5in', 'cm')).toBe('6.5in');
    // No unit, no value, or an unusable value is not a size.
    expect(parseCustomSizeField('16.5', undefined)).toBeNull();
    expect(parseCustomSizeField('16.5', '')).toBeNull();
    expect(parseCustomSizeField('', 'cm')).toBeNull();
    expect(parseCustomSizeField('abc', 'cm')).toBeNull();
    expect(parseCustomSizeField(17, 'cm')).toBeNull();
    expect(parseCustomSizeField('0', 'cm')).toBeNull();
    expect(parseCustomSizeField('101', 'cm')).toBeNull();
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
