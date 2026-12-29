import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as mobile-source.test.mjs): card
// equal-height alignment and the stacking ladder live in component <style>
// blocks and utility classes no unit render exercises in a grid row.
describe('layout alignment and stacking ladder', () => {
  it('product cards reserve two name lines and pin chips to the foot', () => {
    const card = readFileSync('src/design/ProductCard.astro', 'utf8');
    expect(card).toContain('card-link flex h-full flex-col');
    expect(card).toContain('-webkit-line-clamp: 2');
    expect(card).toContain('min-height: calc(2 * 1.42em)');
    expect(card).toContain('margin: auto 0 0');
  });

  it('cookie consent sits below the cart drawer on the z ladder', () => {
    const consent = readFileSync('src/features/analytics/Analytics.astro', 'utf8');
    expect(consent).toContain('fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 right-4 z-30');
    const layout = readFileSync('src/layouts/Layout.astro', 'utf8');
    expect(layout).toContain('fixed inset-0 z-40');
    const header = readFileSync('src/design/Header.astro', 'utf8');
    expect(header).toContain('sticky top-0 z-20');
  });

  it('faq breakpoint matches the 639px small-screen step', () => {
    const faqs = readFileSync('src/features/product-faq/Faqs.astro', 'utf8');
    expect(faqs).toContain('max-width:639px');
    expect(faqs).not.toContain('max-width:640px');
  });
});
