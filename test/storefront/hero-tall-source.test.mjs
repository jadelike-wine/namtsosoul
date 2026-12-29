import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Captain correction: the hero stretches full-bleed and tall like the
// competitor (~802px at a 1920px viewport) instead of shrinking into the
// header content column (the reverted 3faabba alignment).
describe('hero full-bleed tall guards', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('sizes the carousel full width up to the competitor 802px height', () => {
    const home = read('src/design/Home.astro');
    expect(home).toContain('height: min(83.2svh, 802px);');
    expect(home).toContain('min-height: clamp(440px, 83.2svh, 802px);');
    // No content-column containment left over from the reverted change.
    expect(home).not.toContain('max-width: calc(72rem - 3rem);');
    expect(home).not.toContain('aspect-ratio: 2.4 / 1;');
    // iPad / phone frames keep the left-anchored crop that preserves the
    // baked copy.
    expect(home).toContain('height: min(64vw, 680px);');
    expect(home).toContain('object-position: 8% center;');
    expect(home).toContain('height: min(85vw, 460px); min-height: 300px;');
    expect(home).toContain('object-position: 0% center;');
  });

  it('keeps both ornament bands full width with the hero', () => {
    const home = read('src/design/Home.astro');
    expect(home.match(/<OrnamentBand \/>/g)).toHaveLength(2);
    expect(home).not.toContain('<OrnamentBand contained />');
    // 8px five-colour strip, full width, equal fifths under the hero.
    expect(home).toContain('class="hero-colorbar"');
    expect(home).toContain('grid-template-columns: repeat(5, 1fr);');
    expect(home).toContain('height: 8px;');
  });
});
