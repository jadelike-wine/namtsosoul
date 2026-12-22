import { describe, expect, it } from 'vitest';
import { DEFAULT_BRAND_VALUES, blankBrandValues, parseBrandValues, readBrandValuesForm, validateBrandValues } from './brandValues';
import { buildBrandValues } from '../storefront/brandValues';
import { brandValueTitle } from '../../design/brandValueTitle';

describe('WHY KAILASH ORIGIN brand values', () => {
  it('uses the requested enabled default when settings are absent', () => {
    const parsed = parseBrandValues(null);
    expect(parsed).toEqual({ status: 'valid', config: DEFAULT_BRAND_VALUES });
    expect(buildBrandValues(parsed)?.items.map((item) => item.title)).toHaveLength(4);
  });

  it('localizes built-in and legacy labels without replacing custom titles', () => {
    expect(brandValueTitle('02 — HANDCRAFTED SOUL', false)).toBe('CRAFTED WITH SOUL');
    expect(brandValueTitle('02 — HANDCRAFTED SOUL', true)).toBe('匠心手作');
    expect(brandValueTitle("NATURE'S PURITY", true)).toBe('自然纯净');
    expect(brandValueTitle('Integration craft', true)).toBe('Integration craft');
  });

  it('fails closed for legacy documents', () => {
    expect(parseBrandValues(JSON.stringify({ schema: 1, trustEnabled: true })).status).toBe('invalid');
  });

  it('reads the four fixed rows and supports the global switch', () => {
    const base = blankBrandValues();
    const get = (name: string) => ({
      enabled: 'on', eyebrow: 'EYEBROW', title: 'TITLE',
      item0_icon: base.items[0]!.icon, item0_title: 'A', item0_body: 'A body',
      item1_icon: base.items[1]!.icon, item1_title: 'B', item1_body: 'B body',
      item2_icon: base.items[2]!.icon, item2_title: 'C', item2_body: 'C body',
      item3_icon: base.items[3]!.icon, item3_title: 'D', item3_body: 'D body',
    } as Record<string, string>)[name] ?? null;
    const result = readBrandValuesForm(get);
    expect(result.errors).toEqual([]);
    expect(result.document.items[3]!.title).toBe('D');
    expect(validateBrandValues({ ...result.document, enabled: false })).toEqual([]);
  });
});
