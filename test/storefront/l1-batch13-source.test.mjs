import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const categories = readFileSync('src/pages/admin/categories/index.astro', 'utf8');
const categoriesDb = readFileSync('src/features/categories/db.ts', 'utf8');
const tagsPage = readFileSync('src/pages/admin/tags.astro', 'utf8');
const layout = readFileSync('src/layouts/AdminLayout.astro', 'utf8');

describe('L1 batch13 category counts + tag inventory', () => {
  it('flattenTree carries the subtree storefront count to the admin list', () => {
    expect(categoriesDb).toContain('product_count: n.product_count');
  });
  it('category list labels direct vs storefront subtree counts bilingually', () => {
    expect(categories).toContain('前台含子分类在售');
    expect(categories).toContain('Storefront incl. sub-categories');
    expect(categories).toContain('直属本分类的商品数（含下架）');
  });
  it('empty categories are flagged as hidden on the storefront', () => {
    expect(categories).toContain('c.product_count === 0');
    expect(categories).toContain('前台隐藏（无在售商品）');
    expect(categories).toContain('Hidden on storefront (no active products)');
  });
  it('tag inventory is read-only, distinguishes markers, and is in the nav', () => {
    expect(tagsPage).toContain('summarizeTags');
    expect(tagsPage).toContain('标记词');
    expect(tagsPage).toContain('Marker');
    expect(tagsPage).not.toContain('method="POST"');
    expect(layout).toContain("href: '/admin/tags'");
  });
});
