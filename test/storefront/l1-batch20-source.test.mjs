import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('L1 batch20', () => {
  it('catalog cards label service products via the shared rule', () => {
    const card = read('src/features/storefront/productCard.ts');
    expect(card).toContain('serviceProduct: isServiceProduct(product)');
    const tpl = read('src/design/ProductCard.astro');
    expect(tpl).toContain('card-service');
    expect(tpl).toContain('en="Service"');
  });

  it('sign-out is POST-only and the account page posts', () => {
    const logout = read('src/pages/account/logout.astro');
    expect(logout).toContain("Astro.request.method !== 'POST'");
    const account = read('src/pages/account/index.astro');
    expect(account).toContain('<form method="POST" action="/account/logout">');
    expect(account).not.toContain('href="/account/logout"');
  });

  it('admin filter count is a polite live region', () => {
    const bar = read('src/components/FilterBar.astro');
    expect(bar).toContain('role="status" aria-live="polite"');
    expect(bar).toContain('count !== undefined');
  });
});
