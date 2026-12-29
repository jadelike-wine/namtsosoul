// Dashboard caliber guards: aggregates exclude demo orders, the chart cuts
// days on the store calendar, the todo strip exists, and the order CSV is
// formula-guarded with a payment-method column and a truncation signal.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('dashboard caliber', () => {
  const ordersDb = read('src/features/orders/db.ts');
  const dashboard = read('src/pages/admin/index.astro');
  const exportCsv = read('src/pages/admin/orders/export.csv.ts');

  it('orderStats and daily totals exclude demo orders', () => {
    expect(ordersDb).toContain("payment_method != 'demo'");
    expect(ordersDb).toContain('demo_count');
    // Both aggregates route through the shared non-demo clause.
    expect(ordersDb.match(/NON_DEMO_ORDER/g).length).toBeGreaterThanOrEqual(4);
  });

  it('chart buckets by store time zone, passed from settings', () => {
    expect(dashboard).toContain('dailyOrderTotals(env.DB, 14, timeZone)');
    expect(ordersDb).toContain('bucketDailyTotals');
  });

  it('dashboard shows todo counts and the demo warning', () => {
    expect(dashboard).toContain('dashboardTodoCounts');
    expect(dashboard).toContain('Needs attention');
    expect(dashboard).toContain('Demo checkout is still on');
    expect(ordersDb).toContain("state = 'dead'");
    expect(ordersDb).toContain('refund_review_reason IS NOT NULL');
  });

  it('order CSV has payment method, formula guard, BOM, truncation header', () => {
    expect(exportCsv).toContain("'Payment method'");
    expect(exportCsv).toContain('guardFormulaInjection');
    expect(exportCsv).toContain('\\uFEFF');
    expect(exportCsv).toContain('x-export-truncated');
    expect(exportCsv).toContain('EXPORT_ROW_LIMIT + 1');
  });
});
