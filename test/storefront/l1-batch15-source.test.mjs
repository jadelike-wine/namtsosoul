import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('L1 batch 15', () => {
  it('analytics keeps only utm_* campaign tags in page_location', () => {
    const src = read('src/features/analytics/Analytics.astro');
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']) {
      expect(src).toContain(`'${key}'`);
    }
    expect(src).not.toContain('gclid');
    expect(src).toContain('campaign.toString()');
  });

  it('admin FAQ search covers answers and list flags missing Chinese', () => {
    const db = read('src/features/product-faq/db.ts');
    expect(db).toContain('f.answer_markdown LIKE');
    expect(db).toContain('f.answer_markdown_zh LIKE');
    const page = read('src/pages/admin/product-faqs.astro');
    expect(page).toContain('缺中文版');
    expect(page).toContain('搜索名称、问题或答案');
  });

  it('account order list shows carrier tracking when present', () => {
    const page = read('src/pages/account/index.astro');
    expect(page).toContain('trackingUrl(o.tracking_carrier, o.tracking_number)');
    expect(page).toContain("storeChinese ? '物流' : 'Tracking'");
    expect(page).toContain('rel="noopener noreferrer"');
  });
});
