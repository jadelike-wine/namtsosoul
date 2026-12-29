import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as a11y-source.test.mjs): the
// reduced-motion floor lives in shared CSS and the drawer/editor scripts
// read browser state, so no unit render exercises them. These catch
// deletion of the floor that covers every component which never declared
// its own prefers-reduced-motion block (cart drawer, Tailwind transition
// utilities, toggles, catalog/purchase-form hovers, Admin).
describe('reduced-motion floor', () => {
  const base = readFileSync('src/styles/base.css', 'utf8');

  it('near-zeroes animation/transition/scroll for all elements incl. pseudo-elements', () => {
    const floor = base.slice(base.indexOf('Reduced-motion floor'));
    expect(floor).toContain('@media (prefers-reduced-motion: reduce)');
    expect(floor).toContain('*::before');
    expect(floor).toContain('*::after');
    expect(floor).toContain('animation-duration: 0.01ms !important');
    expect(floor).toContain('animation-delay: 0ms !important');
    expect(floor).toContain('transition-duration: 0.01ms !important');
    expect(floor).toContain('transition-delay: 0ms !important');
    expect(floor).toContain('scroll-behavior: auto !important');
  });

  it('cart drawer close does not wait out the slide under reduced motion', () => {
    const layout = readFileSync('src/layouts/Layout.astro', 'utf8');
    expect(layout).toContain("matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300");
  });

  it('admin page editor caret scroll is instant under reduced motion', () => {
    const editor = readFileSync('src/pages/admin/pages/[id]/edit.astro', 'utf8');
    expect(editor).toContain("matchMedia('(prefers-reduced-motion: reduce)').matches");
    expect(editor).not.toContain("behavior: 'smooth',\n      });");
  });

  it('404 hover lift does not jump under reduced motion', () => {
    const notFound = readFileSync('src/design/NotFoundPage.astro', 'utf8');
    expect(notFound).toContain('.not-found-page__primary:hover {\n      transform: none;');
  });
});
