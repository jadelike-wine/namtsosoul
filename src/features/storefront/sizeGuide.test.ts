import { describe, expect, it } from 'vitest';
import { dimensionSpecs, sizeGuideKind } from './sizeGuide';

const itemType = (value: string, value_zh?: string) => [
  { name: 'Item Type', value, ...(value_zh ? { name_zh: '商品类型', value_zh } : {}) },
];

describe('sizeGuideKind', () => {
  it('classifies earrings and charms from the Item Type spec', () => {
    expect(sizeGuideKind({ specs: itemType('Earrings', '耳环'), categorySlugs: [] })).toBe('earrings');
    expect(sizeGuideKind({ specs: itemType('Charm', '挂饰'), categorySlugs: [] })).toBe('charm');
  });

  it('keeps the full guide for sized item types', () => {
    for (const value of ['Bracelet', 'Ring', 'Necklace', 'Pendant necklace']) {
      expect(sizeGuideKind({ specs: itemType(value), categorySlugs: [] })).toBe('jewelry');
    }
  });

  it('falls back to category slugs when specs carry no item type', () => {
    expect(sizeGuideKind({ specs: [], categorySlugs: ['earrings', 'turquoise'] })).toBe('earrings');
    expect(sizeGuideKind({ specs: [], categorySlugs: ['protection-charm'] })).toBe('charm');
    expect(sizeGuideKind({ specs: [], categorySlugs: ['bracelets'] })).toBe('jewelry');
  });

  it('a sized signal wins over earring/charm signals', () => {
    // A charm bracelet is a bracelet; a product filed under both a sized and
    // an unsized category keeps the sizing tables it may need.
    expect(sizeGuideKind({ specs: itemType('Charm bracelet'), categorySlugs: [] })).toBe('jewelry');
    expect(sizeGuideKind({ specs: itemType('Earrings'), categorySlugs: ['necklaces'] })).toBe('jewelry');
    expect(sizeGuideKind({ specs: itemType('Charm'), categorySlugs: ['bracelets'] })).toBe('jewelry');
  });

  it('conflicting or absent signals keep the full guide', () => {
    expect(sizeGuideKind({ specs: [], categorySlugs: ['earrings', 'charms'] })).toBe('jewelry');
    expect(sizeGuideKind({ specs: [], categorySlugs: [] })).toBe('jewelry');
    expect(sizeGuideKind({ specs: itemType('Tibetan rug'), categorySlugs: ['tibetan-rug'] })).toBe('jewelry');
  });
});

describe('dimensionSpecs', () => {
  it('keeps only measurement rows', () => {
    expect(dimensionSpecs([
      { name: 'Item Type', value: 'Earrings' },
      { name: 'Dimensions', value: '4 cm drop' },
      { name: '重量', value: '6 g' },
      { name: 'Material', value: 'Turquoise' },
    ])).toEqual([
      { name: 'Dimensions', value: '4 cm drop' },
      { name: '重量', value: '6 g' },
    ]);
  });
});
