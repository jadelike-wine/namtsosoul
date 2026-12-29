import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('L1 batch10 media library', () => {
  it('unused filter shares the delete-guard predicate', () => {
    const db = read('src/features/media/db.ts');
    expect(db).toContain('UNUSED_MEDIA_SQL');
    // list, count, and the guarded delete all reference the one predicate
    expect(db.match(/UNUSED_MEDIA_SQL/g).length).toBeGreaterThanOrEqual(4);
  });

  it('batch delete goes item by item through the guard and reports skips', () => {
    const api = read('src/pages/api/admin/media.ts');
    expect(api).toContain("batch_delete");
    expect(api).toContain('deleteMediaRecord(env.DB, media.id)');
    expect(api).toContain('skipped');
    const page = read('src/pages/admin/media/index.astro');
    expect(page).toContain('batch-delete-form');
    expect(page).toContain('仅未引用');
  });

  it('missing-alt report is read-only with edit links and a stated cap', () => {
    const db = read('src/features/media/db.ts');
    expect(db).toContain('listMissingAltProductImages');
    expect(db).toContain('countMissingAltProductImages');
    const page = read('src/pages/admin/media/index.astro');
    expect(page).toContain('商品图片 alt 缺失清单');
    expect(page).toContain('/edit`');
  });
});
