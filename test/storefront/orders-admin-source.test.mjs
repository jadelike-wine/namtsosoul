// Admin orders: email/tracking search, store-zone date range, and the export
// truncation warning must stay wired on the list page (batch 11).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('admin orders search/date/export warning', () => {
  const page = read('src/pages/admin/orders/index.astro');
  const filter = read('src/features/orders/filter.ts');

  it('search box and date inputs ride the filter bar', () => {
    expect(page).toContain("name: 'search'");
    expect(page).toContain('dates={{');
    expect(filter).toContain('tracking_number LIKE ?');
  });

  it('date bounds use the store time zone and errors are bilingual', () => {
    expect(page).toContain('orderFilterClause(filters, timeZone)');
    expect(page).toContain('日期范围无效');
    expect(page).toContain('Invalid date range');
  });

  it('export truncation is warned in-page, not only via response header', () => {
    expect(page).toContain('matchCount > ORDER_EXPORT_ROW_LIMIT');
    expect(page).toContain('将被截断');
    expect(page).toContain('would be truncated');
  });
});
