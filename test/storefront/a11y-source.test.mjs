import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as shell-source.test.mjs):
// Layout.astro reads request context, so it cannot render through
// AstroContainer; these catch deletion/renaming of the a11y hooks.
describe('storefront accessibility hooks', () => {
  const layout = readFileSync('src/layouts/Layout.astro', 'utf8');
  const base = readFileSync('src/styles/base.css', 'utf8');

  it('renders a skip link as the first tab stop, targeting <main>', () => {
    expect(layout).toContain('href="#main-content"');
    expect(layout).toContain('Skip to main content');
    expect(layout).toContain('id="main-content"');
    // Skip link must precede the header in DOM order to be the first tab stop.
    expect(layout.indexOf('href="#main-content"')).toBeLessThan(layout.indexOf('<StoreHeader'));
  });

  it('cart drawer manages focus: inert background, trap, return to opener', () => {
    expect(layout).toContain('aria-modal="true"');
    expect(layout).toContain('el.inert = true');
    expect(layout).toContain('el.inert = false');
    expect(layout).toContain("drawer.querySelector('[data-cart-close]')?.focus()");
    expect(layout).toContain('opener.focus()');
    expect(layout).toContain("e.key !== 'Tab'");
  });

  it('keeps a global focus-visible floor under component rings', () => {
    expect(base).toContain(':focus-visible');
    expect(base).toContain('outline: 2px solid var(--color-brand');
  });

  it('cart line controls name the product they act on', () => {
    for (const file of ['src/pages/cart.astro', 'src/pages/partials/cart.astro']) {
      const source = readFileSync(file, 'utf8');
      expect(source).toContain('Quantity for ${l.product.name}');
      expect(source).toContain('Remove ${l.product.name}');
    }
  });
});
