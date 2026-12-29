import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Captain task: hero width aligns with the header row's content edges
// (max-w-6xl + px-4 / sm:px-6) and the ornament band shares that box, so
// banner, band and page content have no stepped edges between them.
describe('hero width alignment guards', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('sizes the carousel and full-bleed hero to the header content box', () => {
    const home = read('src/design/Home.astro');
    expect(home).toContain('width: calc(100% - 2rem);');
    expect(home).toContain('max-width: calc(72rem - 3rem);');
    expect(home).toContain('width: calc(100% - 3rem);');
    expect(home).toContain('width: calc(100% - 1.5rem);');
    // Frame ratio follows the baked 2.4:1 artwork at the aligned width,
    // with the iPad / phone ratios the previous vw heights produced.
    expect(home).toContain('aspect-ratio: 2.4 / 1;');
    expect(home).toContain('aspect-ratio: 1.786 / 1;');
    expect(home).toContain('aspect-ratio: 1.176 / 1;');
    expect(home).not.toContain('height: min(41.67vw, 660px);');
  });

  it('contains both ornament bands in the same box', () => {
    const home = read('src/design/Home.astro');
    expect(home.match(/<OrnamentBand contained \/>/g)).toHaveLength(2);
    const band = read('src/design/OrnamentBand.astro');
    expect(band).toContain('ornament-band--contained');
    expect(band).toContain('max-width: calc(72rem - 3rem);');
  });
});
