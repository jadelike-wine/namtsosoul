import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as loading-source.test.mjs):
// empty states are server-rendered branches that only appear with empty
// data, so no unit render exercises most of them. The contract from the
// empty-state audit: every shopper-facing empty state is bilingual,
// announces itself (role="status") where it is a navigation/fetch result,
// and offers a one-tap exit instead of stranding the shopper.
describe('empty states', () => {
  it('cart drawer empty state announces and offers continue-shopping', () => {
    const partial = readFileSync('src/pages/partials/cart.astro', 'utf8');
    const empty = partial.slice(partial.indexOf('lines.length === 0'));
    expect(empty).toContain('role="status"');
    expect(empty).toContain('catalogPath(storeSettings.homePage)');
    expect(empty).toContain('Continue shopping');
    expect(empty).toContain('继续购物');
    expect(empty).toContain('min-h-11');
  });

  it('empty category and empty catalog offer a one-tap exit', () => {
    const category = readFileSync('src/pages/categories/[slug].astro', 'utf8');
    const categoryEmpty = category.slice(category.indexOf('products.length === 0'));
    expect(categoryEmpty).toContain('role="status"');
    expect(categoryEmpty).toContain('Browse all products');
    expect(categoryEmpty).toContain('浏览全部商品');
    expect(category).toContain('.category-empty-exit a');
    expect(category).toContain('min-height: 2.75rem');

    const catalog = readFileSync('src/design/Catalog.astro', 'utf8');
    const catalogEmpty = catalog.slice(catalog.indexOf('model.products.length === 0'));
    expect(catalogEmpty).toContain('role="status"');
    expect(catalogEmpty).toContain('Back to home');
    expect(catalogEmpty).toContain('返回首页');
    expect(catalog).toContain('.catalog-empty-exit a');
  });

  it('empty search exit keeps a 44px touch target', () => {
    const search = readFileSync('src/pages/search.astro', 'utf8');
    const empty = search.slice(search.indexOf('q && products.length === 0'));
    expect(empty).toContain('role="status"');
    expect(empty).toContain('Browse all products');
    expect(empty).toContain('min-h-11');
  });

  it('admin FAQ empty distinguishes filtered from truly empty', () => {
    const faqs = readFileSync('src/pages/admin/product-faqs.astro', 'utf8');
    // "No matching" for a never-populated library was wrong and offered
    // no way out of a filter; both branches now carry an exit link.
    expect(faqs).toContain('No FAQs match these filters.');
    expect(faqs).toContain('Clear filters');
    expect(faqs).toContain('清除筛选');
    expect(faqs).toContain('No FAQs yet.');
    expect(faqs).toContain('Create the first one');
  });

  it('dynamic admin empty notes announce via role="status"', () => {
    // These appear/disappear from client script (last row removed, picks
    // cleared, picker fetch returns nothing), so they are live regions.
    const assignments = readFileSync('src/features/product-story/Assignments.astro', 'utf8');
    expect(assignments).toContain('data-assigned-empty role="status"');
    const selection = readFileSync('src/pages/admin/home-selection.astro', 'utf8');
    expect(selection).toContain('data-empty-note role="status"');
    const picker = readFileSync('src/features/media/MediaPicker.astro', 'utf8');
    expect(picker).toContain('<p role="status" class="col-span-full');
    expect(picker).toContain('No images yet. Upload one above.');
    expect(picker).toContain('还没有图片。可在上方上传。');
  });
});
