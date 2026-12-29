import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as button/mobile-source): the
// drawer line layout is markup + utilities, so no unit render measures
// it. Measured in headless Chromium before the fix: the line's
// min-content (thumbnail 64 + gaps 32 + qty/UPDATE/REMOVE column ≈203 +
// line price ≈52 + body px-6 48 ≈ 399px) pushed the line price past the
// panel's right edge on ≤390px phones — at 360px it ended at 375px,
// clipped but still clickable. These catch removal of the shrink/wrap
// pair that keeps the price inside the panel.
describe('cart drawer line layout', () => {
  const partial = readFileSync('src/pages/partials/cart.astro', 'utf8');
  const layout = readFileSync('src/layouts/Layout.astro', 'utf8');
  const base = readFileSync('src/styles/base.css', 'utf8');

  it('lets the middle column shrink below its min-content', () => {
    expect(partial).toContain('class="flex min-w-0 flex-1 flex-col"');
  });

  it('wraps the qty/update/remove row instead of overflowing', () => {
    expect(partial).toContain('class="mt-auto flex flex-wrap items-center gap-x-4 pt-2"');
  });

  it('breaks long unspaced names instead of widening the line', () => {
    expect(partial).toContain('text-sm leading-snug break-words');
    expect(partial).toContain('mt-0.5 text-xs break-words');
  });

  it('pins the panel to the right edge within the viewport', () => {
    // right-0 + w-full capped at max-w-md: the panel itself never
    // exceeds the viewport (measured right edge == innerWidth at
    // 320–1280px, locked and unlocked); only its contents could.
    expect(layout).toContain('absolute right-0 top-0 flex h-full w-full max-w-md');
    expect(layout).not.toContain('w-screen');
  });

  it('keeps drawer content clear of landscape safe areas', () => {
    const panel = base.slice(base.indexOf('[data-cart-panel]'));
    expect(panel).toContain('padding-left: env(safe-area-inset-left)');
    expect(panel).toContain('padding-right: env(safe-area-inset-right)');
    expect(panel).toContain('padding-bottom: env(safe-area-inset-bottom)');
  });
});
