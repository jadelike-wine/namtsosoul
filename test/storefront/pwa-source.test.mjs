import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as print-source.test.mjs):
// installability has no unit-render surface, and each piece silently
// degrades on its own — drop the manifest link and Android stops
// offering install, drop theme-color and chrome reverts to default.
describe('pwa surface', () => {
  const layout = readFileSync('src/layouts/Layout.astro', 'utf8');

  it('links the generated manifest and paints chrome the canvas colour', () => {
    expect(layout).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(layout).toContain('name="theme-color" content={THEME_COLOR}');
  });

  it('carries the iOS home-screen metas Safari needs instead', () => {
    expect(layout).toContain('name="apple-mobile-web-app-capable"');
    expect(layout).toContain('name="apple-mobile-web-app-title"');
    expect(layout).toContain('rel="apple-touch-icon" sizes="180x180"');
  });

  it('ships real 192/512/maskable PNGs at the declared sizes', () => {
    // PNG IHDR width/height sit at bytes 16..24.
    const dims = (path) => {
      const buf = readFileSync(path);
      return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
    };
    expect(dims('public/icon-192.png')).toEqual([192, 192]);
    expect(dims('public/icon-512.png')).toEqual([512, 512]);
    expect(dims('public/icon-maskable-512.png')).toEqual([512, 512]);
  });
});
