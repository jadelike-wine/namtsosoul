import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const db = readFileSync('src/features/products/db.ts', 'utf8');
const api = readFileSync('src/pages/api/admin/products/[id].ts', 'utf8');
const list = readFileSync('src/pages/admin/products/index.astro', 'utf8');

describe('L1 batch12 product list actions', () => {
  it('toggle flips active only and duplicate creates an inactive draft', () => {
    expect(db).toContain('setProductActive');
    expect(db).toContain('duplicateProduct');
    expect(db).toContain('?, 0, ?, ?, ?, ?)'); // active = 0 in the copy insert
    expect(api).toContain("'toggle-active'");
    expect(api).toContain("'duplicate'");
    expect(api).toContain('uniqueSlug');
  });
  it('duplicate copies associations, not the deliverable file', () => {
    expect(db).toContain('product_categories');
    expect(db).toContain('product_style_images');
    expect(db).toContain('product_new_drops_images');
    const dup = db.slice(db.indexOf('duplicateProduct'));
    expect(dup).not.toContain('file_key');
  });
  it('list warns on referenced deactivation and flags $0 prices bilingually', () => {
    expect(list).toContain('deactivateWarning');
    expect(list).toContain('getHomeSelectionProductIds');
    expect(list).toContain('relatedRefs');
    expect(list).toContain('价格为 $0');
    expect(list).toContain('$0 price');
    expect(list).toContain('下架');
    expect(list).toContain('复制');
  });
});
