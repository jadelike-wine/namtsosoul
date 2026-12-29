import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as motion/loading-source): the
// pressed and disabled floors live in shared CSS, so no unit render
// exercises them. These catch deletion of the floors and of the rule
// ORDER that lets a busy button keep its progress cursor.
describe('button / link states', () => {
  const base = readFileSync('src/styles/base.css', 'utf8');

  it('gives every enabled button a pressed state (touch has no hover)', () => {
    expect(base).toContain('button:not(:disabled):active');
    expect(base).toContain("input[type='submit']:not(:disabled):active");
    expect(base).toContain("[role='button']:not([aria-disabled='true']):active");
    expect(base).toContain('summary:active');
    const floor = base.slice(base.indexOf('Pressed floor'));
    expect(floor).toContain('filter: brightness(0.92)');
    // Links stay out: a darkened nav link reads as visited.
    expect(base).not.toContain('a:active');
  });

  it('gives disabled buttons a not-allowed cursor, without global dimming', () => {
    const floor = base.slice(base.indexOf('Disabled cursor floor'), base.indexOf('Pending floor'));
    expect(floor).toContain('button:disabled');
    expect(floor).toContain("input[type='submit']:disabled");
    expect(floor).toContain('cursor: not-allowed');
    // Permanent disabled states draw their own look; a global opacity
    // here would double-dim them.
    expect(floor).not.toContain('opacity:');
  });

  it('declares the disabled floor before pending so progress wins the tie', () => {
    // button:disabled and button[aria-busy='true'] tie on specificity,
    // so source order decides the cursor on a busy (disabled) button.
    expect(base.indexOf('cursor: not-allowed')).toBeLessThan(base.indexOf('cursor: progress'));
  });

  it('marks permanent-delete buttons with the same danger outline', () => {
    const faqs = readFileSync('src/pages/admin/product-faqs.astro', 'utf8');
    expect(faqs).toContain('border-red-700 p-3 text-red-700 hover:bg-red-50');
    const stories = readFileSync('src/pages/admin/story-blocks.astro', 'utf8');
    expect(stories).toContain('border-red-700 p-2 text-red-700 hover:bg-red-50');
  });
});
