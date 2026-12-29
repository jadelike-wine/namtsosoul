import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level guards for L1 batch 5 (admin-order / media-library /
// home-config audits): wiring that unit tests on the pure helpers cannot see.
describe('l1 batch5 wiring guards', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('refuses fulfillment for unpaid / fully refunded orders in the route', () => {
    const route = read('src/pages/api/admin/orders/[id].ts');
    expect(route).toContain("action === 'fulfill' || action === 'label_rates' || action === 'buy_label'");
    expect(route).toContain('此订单已全额退款，不能标记发货。');
    expect(route).toContain('此订单尚未付款，不能标记发货。');
    // The guarded UPDATE repeats the predicate (refund race).
    expect(read('src/features/orders/db.ts')).toContain('AND ${FULFILLABLE_ORDER_SQL}');
    expect(read('src/features/shipping/labelStore.ts')).toContain('${FULFILLABLE_ORDER_SQL}');
  });

  it('searches the media library by filename, keeping q across pages', () => {
    const page = read('src/pages/admin/media/index.astro');
    expect(page).toContain('parseMediaSearch(Astro.url.searchParams)');
    expect(page).toContain("q: search ?? undefined");
    expect(page).toContain('按文件名搜索');
    // Count and list share the search predicate.
    const db = read('src/features/media/db.ts');
    expect(db.match(/original_name LIKE/g)).toHaveLength(2);
  });

  it('badges home-selection picks that already sit in NEW DROPS', () => {
    const page = read('src/pages/admin/home-selection.astro');
    expect(page).toContain('selectHomeSections(');
    expect(page).toContain('已在 NEW DROPS · 前台精选将跳过');
    expect(page).toContain('In NEW DROPS · skipped in SELECTION');
  });
});
