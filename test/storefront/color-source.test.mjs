import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

// Contrast guard (color audit): the pairs below are the small-text
// foreground/background combinations the design tokens and Admin palette
// actually render. Ratios are computed from the source hexes so a token
// tweak that drops a pair under WCAG AA fails here, not in production.
function luminance(hex) {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function token(source, name) {
  const match = source.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
  expect(match, `token ${name}`).toBeTruthy();
  return match[1];
}

describe('color contrast floors', () => {
  it('storefront text tokens clear 4.5:1 on paper and surface', () => {
    const tokens = readFileSync('src/design/tokens.css', 'utf8');
    for (const fg of ['--color-ink', '--color-muted', '--color-faint', '--color-accent', '--color-brand']) {
      for (const bg of ['--color-paper', '--color-surface']) {
        expect(ratio(token(tokens, fg), token(tokens, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(ratio(token(tokens, '--color-on-brand'), token(tokens, '--color-brand'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token(tokens, '--color-on-brand'), token(tokens, '--color-brand-hover'))).toBeGreaterThanOrEqual(4.5);
  });

  it('admin text tokens clear 4.5:1 on paper and surface', () => {
    const admin = readFileSync('src/styles/admin.css', 'utf8');
    for (const fg of ['--color-ink', '--color-muted', '--color-faint', '--color-accent']) {
      for (const bg of ['--color-paper', '--color-surface']) {
        expect(ratio(token(admin, fg), token(admin, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('admin status palette clears 4.5:1 (no Element-Plus light defaults)', () => {
    const admin = readFileSync('src/styles/admin.css', 'utf8');
    for (const banned of ['#409eff', '#f56c6c', '#f89898', '#a66b17', '#c45656']) {
      expect(admin).not.toContain(banned);
    }
    // White button text on the primary/danger fills, status text on tints.
    expect(ratio('#ffffff', '#1860b8')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#ffffff', '#d93a3a')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#8f5a10', '#fdf6ec')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#b03a3a', '#fef0f0')).toBeGreaterThanOrEqual(4.5);
  });

  it('admin small text never uses gray-400 (2.54:1 on light surfaces)', () => {
    const walk = (dir) =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`],
      );
    for (const file of walk('src/pages/admin').concat(walk('src/layouts'), walk('src/features/products'))) {
      if (file.endsWith('.astro')) {
        expect(readFileSync(file, 'utf8'), file).not.toContain('text-gray-400');
      }
    }
  });

  it('size-guide kicker clears 4.5:1 on both its dark and light surfaces', () => {
    const guide = readFileSync('src/design/JewelrySizeGuide.astro', 'utf8');
    expect(guide).toContain('.guide-kicker { margin: 0 0 .35rem; color: #d2a668;');
    expect(ratio('#d2a668', '#282828')).toBeGreaterThanOrEqual(4.5);
    const detail = readFileSync('src/design/ProductDetail.astro', 'utf8');
    expect(detail).toContain('.info-drawer__panel :global(.guide-kicker) { color: #8a5a16; }');
    expect(ratio('#8a5a16', '#fbfaf7')).toBeGreaterThanOrEqual(4.5);
  });
});
