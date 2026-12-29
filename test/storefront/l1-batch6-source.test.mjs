import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level guards for L1 batch 6 (admin-category-tag / admin-page-menu /
// admin-product audits): copy-only surfaces with no single render covering them.
describe('l1 batch6 copy guards', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('names the linked product count in the category delete confirm', () => {
    const page = read('src/pages/admin/categories/index.astro');
    expect(page).toContain('关联商品 ${n} 件（删除分类不会删除商品');
    expect(page).toContain('linked product');
    expect(page).toContain('data-confirm={deleteConfirm.get(c.id)}');
  });

  it('refuses overlong menu labels with the cap named, bilingual', () => {
    const api = read('src/pages/api/admin/navigation.ts');
    expect(api).toContain('isLabelTooLong(form.get(\'label\'))');
    expect(api).toContain('菜单标签最多 ${MAX_MENU_LABEL} 个字符');
    expect(api).toContain('Menu labels are limited to ${MAX_MENU_LABEL} characters');
  });

  it('badges products missing a Chinese name in the admin list', () => {
    const page = read('src/pages/admin/products/index.astro');
    expect(page).toContain("!p.name_zh?.trim()");
    expect(page).toContain('缺中文名');
    expect(page).toContain('No Chinese name');
  });
});
