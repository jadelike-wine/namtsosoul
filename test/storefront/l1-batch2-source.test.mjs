import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level guards for L1 batch 2 (admin-category-tag / admin-promo /
// icon audits): copy-only surfaces with no single render covering them.
describe('l1 batch2 copy guards', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('explains reserved marker tags under the product tags input', () => {
    const form = read('src/features/products/ProductForm.astro');
    // Selection markers, bilingual, with the removal consequence.
    expect(form).toContain('featured</code> / <code>selection</code> / <code>精选</code>');
    expect(form).toContain('删除即退出标记精选池');
    expect(form).toContain('removing the tag takes it out of the tagged pool');
    // new/新品 are reserved only; the badge follows the listing date.
    expect(form).toContain('NEW DROPS 的新品徽章按上架日期自动显示，与标签无关');
    expect(form).toContain('the NEW DROPS badge follows the listing date, not tags');
  });

  it('keeps the announcement example amount-free and warns to sync it', () => {
    const settings = read('src/pages/admin/settings.astro');
    expect(settings).not.toContain('满 50 美元免运费');
    expect(settings).not.toContain('Free shipping on orders over $50');
    expect(settings).toContain('满额免运费，详见配送政策');
    expect(settings).toContain('改免运费门槛或费率后，请同步检查这里的金额说法');
    expect(settings).toContain('after changing the free-shipping threshold or rates, update any amounts quoted here');
    // The shipping page warnings point back at the announcement bar too.
    const shipping = read('src/pages/admin/shipping.astro');
    expect(shipping).toContain('设置页公告栏');
    expect(shipping).toContain('announcement bar (Settings)');
  });

  it('localizes the hero carousel dot aria-labels', () => {
    const home = read('src/design/Home.astro');
    expect(home).toContain("aria-label={zh ? `转到第 ${index + 1} 张` : `Go to slide ${index + 1}`}");
  });
});
