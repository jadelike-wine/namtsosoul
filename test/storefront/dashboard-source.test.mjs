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

  it('orderStats and daily totals use the shared paid/non-demo caliber', () => {
    const caliber = read('src/features/orders/caliber.ts');
    expect(caliber).toContain("status = 'paid'");
    expect(caliber).toContain("payment_method != 'demo'");
    expect(ordersDb).toContain('demo_count');
    // Stats, daily chart, and todo counts all route through PAID_REAL_ORDER;
    // customer LTV, product sold, and the Shopify export share the predicate.
    expect(ordersDb.match(/PAID_REAL_ORDER/g).length).toBeGreaterThanOrEqual(6);
    expect(read('src/features/customers/db.ts')).toContain('PAID_REAL_ORDER');
    expect(read('src/features/products/db.ts')).toContain("paidRealOrderSql('o')");
    expect(read('src/features/shopify/db.ts')).toContain("paidRealOrderSql('o')");
  });

  it('chart buckets by store time zone, passed from settings', () => {
    expect(dashboard).toContain('dailyOrderTotals(env.DB, 14, timeZone, getConfig().currency)');
    expect(dashboard).toContain('orderStats(env.DB, getConfig().currency)');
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
