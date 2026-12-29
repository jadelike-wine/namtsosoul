import { describe, expect, it } from 'vitest';
import { summarizeTags } from './tags';

describe('summarizeTags', () => {
  it('counts products per tag, merging case variants under the first spelling', () => {
    const rows = [
      { tags: 'Turquoise, Cotton Cord', active: 1 },
      { tags: 'turquoise, Agate', active: 0 },
      { tags: null, active: 1 },
      { tags: '', active: 1 },
    ];
    expect(summarizeTags(rows)).toEqual([
      { tag: 'Turquoise', products: 2, activeProducts: 1, marker: false },
      { tag: 'Agate', products: 1, activeProducts: 0, marker: false },
      { tag: 'Cotton Cord', products: 1, activeProducts: 1, marker: false },
    ]);
  });

  it('flags curation markers apart from material tags', () => {
    const rows = [{ tags: 'featured, 精选, New, Lava Stone', active: 1 }];
    const byTag = new Map(summarizeTags(rows).map((t) => [t.tag, t.marker]));
    expect(byTag.get('featured')).toBe(true);
    expect(byTag.get('精选')).toBe(true);
    expect(byTag.get('New')).toBe(true);
    expect(byTag.get('Lava Stone')).toBe(false);
  });

  it('counts a product once even if its stored list repeats a tag', () => {
    expect(summarizeTags([{ tags: 'Agate, agate, Agate', active: 1 }])).toEqual([
      { tag: 'Agate', products: 1, activeProducts: 1, marker: false },
    ]);
  });
});
