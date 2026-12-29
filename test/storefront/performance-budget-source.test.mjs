import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Performance budget guard (audit ⑤): static assets ship as-is, so a
// single oversized or unreferenced file silently taxes every deploy
// and, when referenced, every visitor. Budgets are deliberately a
// little above current sizes — raising one should be a conscious
// edit here, not an accident in public/.
const MAX_PUBLIC_FILE_BYTES = 300_000;
const MAX_BRAND_IMAGE_BYTES = 60_000;

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

describe('performance budget', () => {
  it('keeps every public asset within the single-file budget', () => {
    const oversized = walk('public')
      .map((path) => [path, statSync(path).size])
      .filter(([, size]) => size > MAX_PUBLIC_FILE_BYTES);
    expect(oversized).toEqual([]);
  });

  it('ships brand value images as small WebP, not PNG', () => {
    // values.png (1.17MB, unreferenced) and the four 115–157KB PNG
    // icons were removed in L1 batch41; the WebP replacements are
    // ~9–14KB each at the same 440×440 display size.
    expect(existsSync('public/brand/values.png')).toBe(false);
    const brand = walk('public/brand');
    expect(brand.length).toBeGreaterThan(0);
    for (const path of brand) {
      expect(path.endsWith('.webp'), path).toBe(true);
      expect(statSync(path).size, path).toBeLessThanOrEqual(MAX_BRAND_IMAGE_BYTES);
    }
    const detail = readFileSync('src/design/ProductDetail.astro', 'utf8');
    expect(detail).toContain('/brand/${item.icon}.webp');
    expect(detail).not.toContain('/brand/${item.icon}.png');
  });

  it('loads no web fonts', () => {
    // Zero web fonts is a deliberate budget line (audit ⑤); adding
    // one needs a captain decision, which should also update this.
    const offenders = walk('src')
      .filter((path) => /\.(astro|css|ts)$/.test(path))
      .filter((path) => readFileSync(path, 'utf8').includes('@font-face'));
    expect(offenders).toEqual([]);
  });
});
