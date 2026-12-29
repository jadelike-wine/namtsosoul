import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Source-level assertions (same rationale as a11y-source.test.mjs): icons are
// inline SVG in templates, so no unit render enumerates them. The audit found
// the set healthy but relying on parent aria-hidden in a few places; every
// decorative SVG now carries its own, and the one informative SVG (revenue
// chart) carries role="img" + a label.
function astroFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return astroFiles(path);
    return entry.name.endsWith('.astro') ? [path] : [];
  });
}

describe('icon accessibility', () => {
  it('every inline svg is decorative-hidden or a labelled image', () => {
    const offenders = [];
    for (const file of astroFiles('src')) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/<svg\b[^>]*>/gs)) {
        const tag = match[0];
        if (!tag.includes('aria-hidden="true"') && !tag.includes('role="img"')) {
          offenders.push(`${file}: ${tag.slice(0, 80)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('hero carousel icon controls are labelled in both locales', () => {
    const home = readFileSync('src/design/Home.astro', 'utf8');
    expect(home).toContain("zh ? '上一张' : 'Previous slide'");
    expect(home).toContain("zh ? '下一张' : 'Next slide'");
    expect(home).toContain("zh ? '选择幻灯片' : 'Choose slide'");
  });
});

describe('badge consistency', () => {
  it('sold-out badge is the same ink pill on card, selector and gallery', () => {
    const card = readFileSync('src/design/ProductCard.astro', 'utf8');
    const selector = readFileSync('src/design/ProductSelector.astro', 'utf8');
    const gallery = readFileSync(
      'src/features/storefront/controls/ProductGallery.astro',
      'utf8',
    );
    // Card + gallery: Tailwind form of the selector's .ps-badge--soldout
    // (ink background, paper text, pill, 0.65rem bold uppercase).
    for (const source of [card, gallery]) {
      expect(source).toContain('rounded-full bg-ink');
      expect(source).toContain('text-[0.65rem] font-bold uppercase tracking-[0.14em] text-paper');
    }
    expect(selector).toContain('.ps-badge--soldout');
    expect(selector).toContain('background: var(--color-ink)');
    expect(selector).toContain('color: var(--color-paper)');
  });

  it('footer social icons share one rendered size', () => {
    const footer = readFileSync('src/design/Footer.astro', 'utf8');
    const sizes = [...footer.matchAll(/<svg\s+width="(\d+)"\s+height="(\d+)"/g)].map(
      (m) => `${m[1]}x${m[2]}`,
    );
    expect(sizes.length).toBeGreaterThan(0);
    expect(new Set(sizes)).toEqual(new Set(['19x19']));
  });
});
