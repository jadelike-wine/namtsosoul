import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Plain admin tables (no admin-table card layout) need a horizontal-scroll
// wrapper with a min width, or they crush/overflow on small screens.
describe('admin plain tables scroll on small screens', () => {
  it('dashboard recent-orders and low-stock tables are wrapped', () => {
    const page = readFileSync('src/pages/admin/index.astro', 'utf8');
    expect(page.match(/overflow-x-auto/g)?.length).toBeGreaterThanOrEqual(2);
    expect(page).toContain('min-w-[28rem]');
    expect(page).toContain('min-w-[16rem]');
  });

  it('shopify export-history table is wrapped', () => {
    const page = readFileSync('src/pages/admin/shopify.astro', 'utf8');
    expect(page).toContain('overflow-x-auto');
    expect(page).toContain('min-w-[36rem]');
  });

  it('navigation reorder failure leaves a banner marker across the reload', () => {
    const page = readFileSync('src/pages/admin/navigation.astro', 'utf8');
    expect(page).toContain('data-reorder-failed');
    expect(page).toContain('role="alert"');
    expect(page).toContain("sessionStorage.setItem('nav-reorder-failed', '1')");
    expect(page).toContain("sessionStorage.removeItem('nav-reorder-failed')");
  });
});
