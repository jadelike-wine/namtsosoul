import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level guards for L1 batch 3 (admin-product / media-library / FAQ
// audits): admin surfaces whose behavior is form wiring, not pure logic
// (validateVariantForm itself is unit-tested in form.test.ts).
describe('l1 batch3 guards', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('validates variant/add-on fields before the product route writes', () => {
    const route = read('src/pages/api/admin/products/[id].ts');
    const validateAt = route.indexOf('validateVariantForm(form, tr)');
    const writeAt = route.indexOf('await updateProduct(');
    expect(validateAt).toBeGreaterThan(-1);
    expect(writeAt).toBeGreaterThan(validateAt);
  });

  it('confirms media deletion bilingually, naming the file and irreversibility', () => {
    const media = read('src/pages/admin/media/index.astro');
    expect(media).toContain('data-confirm={');
    expect(media).toContain('永久删除「${m.original_name}」？文件将从媒体库彻底移除，无法恢复。');
    expect(media).toContain('cannot be recovered');
    // No-JS fallback confirm, same as the other admin delete forms.
    expect(media).toContain("onsubmit={`return confirm('");
  });

  it('shows the FAQ answer-sync blast radius before saving', () => {
    const page = read('src/pages/admin/product-faqs.astro');
    expect(page).toContain('faqSyncOthers(env.DB,id,model.question,model.question_zh)');
    expect(page).toContain('overwrite the answers on ${syncOthers} other FAQ');
    expect(page).toContain('本次保存还会覆盖另外 ${syncOthers} 条同名 FAQ 的答案');
    // The count query mirrors saveFaq's transitive either-language group.
    const db = read('src/features/product-faq/db.ts');
    expect(db).toContain('export async function faqSyncOthers');
    expect(db).toContain('WHERE (?3 IS NULL OR id<>?3)');
  });
});
