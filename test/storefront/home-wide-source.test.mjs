import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Captain: home content margins were too wide vs kailashenergy (1920px:
// collections 1339px/283px margins, products 1370px/268px). The home
// measure widens to a ~1360px content column, home-scoped via tokens on
// .home so catalog/product/content pages keep the global 72rem measure.
describe('home wide measure guards', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('widens the home content column to ~1360px with header gutters', () => {
    const home = read('src/design/Home.astro');
    // Box cap = 1360px content + 52px gutters each side (desktop).
    expect(home).toContain('--page-max: calc(85rem + 104px);');
    expect(home).toContain('--page-pad-x: 52px;');
    // iPad / phone gutters match the header.
    expect(home).toContain('@media (max-width: 1279px)');
    expect(home).toContain('--page-pad-x: 24px;');
    expect(home).toContain('@media (max-width: 767px)');
    expect(home).toContain('--page-pad-x: 16px;');
    // Sections still consume the shared tokens (inheritance does the work).
    expect(home).toContain('max-width: var(--page-max, 72rem);');
    const selector = read('src/design/ProductSelector.astro');
    expect(selector).toContain('max-width: var(--page-max, 72rem);');
  });

  it('keeps the global measure for non-home pages', () => {
    const tokens = read('src/design/tokens.css');
    expect(tokens).toContain('--page-max: 72rem;');
    expect(tokens).toContain('--page-pad-x: 1.5rem;');
  });
});
