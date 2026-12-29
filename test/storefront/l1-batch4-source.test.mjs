import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level guards for L1 batch 4 (admin-settings / admin-customer /
// admin-page-menu audits): wiring that pure unit tests cannot see.
describe('l1 batch4 guards', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('validates settings formats before writing', () => {
    const settings = read('src/pages/admin/settings.astro');
    expect(settings).toContain('stripeSecretKeyError(suppliedSecret');
    expect(settings).toContain('stripeWebhookSecretError(');
    expect(settings).toContain('emailFieldError(');
    expect(settings).toContain('opennodeUrlError(opennodeUrl');
    // Test key on a live host warns without blocking the save.
    expect(settings).toContain("saveWarning = 'stripe-test-key'");
    expect(settings).toContain('x-save-warning');
  });

  it('counts customer lifetime from paid non-demo orders and searches email', () => {
    const db = read('src/features/customers/db.ts');
    // Paid/non-demo caliber is the shared PAID_REAL_ORDER predicate now
    // (orders/caliber.ts), not a local copy in this file.
    expect(db).toContain('PAID_REAL_ORDER');
    const caliber = read('src/features/orders/caliber.ts');
    expect(caliber).toContain("status = 'paid'");
    expect(caliber).toContain("payment_method != 'demo'");
    expect(db).toContain('ESCAPE');
    const index = read('src/pages/admin/customers/index.astro');
    expect(index).toContain('name="q"');
    expect(index).toContain('仅统计已支付订单');
  });

  it('warns on policy-page slug edit and delete', () => {
    const edit = read('src/pages/admin/pages/[id]/edit.astro');
    expect(edit).toContain('isPolicySlug(page.slug)');
    expect(edit).toContain('policySlugWarning(page.slug, adminChinese)');
    const index = read('src/pages/admin/pages/index.astro');
    expect(index).toContain('isPolicySlug(page.slug)');
  });
});
