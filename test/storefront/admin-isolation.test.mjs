import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Deliberately .mjs: reads source files, like boundary.test.mjs.
//
// Admin is upstream chrome and must stay readable no matter how the storefront
// design evolves. When it shared global.css, a dark storefront design's
// near-black paper and texture landed behind every authenticated Admin page
// while core Admin text stayed hardcoded dark — about 1.1:1. These assertions
// pin the isolation: the Admin stylesheet entry must never pull in the design
// tokens, and the layout must use it. The compiled-CSS check
// (scripts/check-built-css.mjs) verifies the same property in the built output.

const admin = readFileSync('src/styles/admin.css', 'utf8');
const layout = readFileSync('src/layouts/AdminLayout.astro', 'utf8');

describe('the Admin stylesheet entry', () => {
  it('never imports the storefront design tokens', () => {
    expect(admin).not.toContain('../design/tokens.css');
    expect(admin).not.toContain('./overrides.css');
  });

  it('declares its own stable tokens for everything Admin renders with', () => {
    for (const token of [
      '--color-brand:',
      '--color-brand-hover:',
      '--color-ink:',
      '--color-accent:',
      '--color-paper:',
      '--color-line:',
      '--color-surface:',
      '--color-muted:',
      '--color-faint:',
      '--color-on-brand:',
    ]) {
      expect(admin, `admin.css is missing ${token}`).toContain(token);
    }
  });

  it('shares the structural rules through base.css', () => {
    expect(admin).toContain('./base.css');
  });

  it('excludes src/design from its Tailwind scan', () => {
    expect(admin).toContain('@source not "../design";');
  });
});

describe('AdminLayout', () => {
  it('imports the Admin entry, not the storefront one', () => {
    expect(layout).toContain("import '../styles/admin.css';");
    expect(layout).not.toContain("import '../styles/global.css'");
  });

  it('sets the page colours from Admin tokens on <body>', () => {
    // Raw grays deeper in the layout are fine — Admin's tokens are frozen
    // light, so gray-on-paper is always readable there. What must hold is
    // that the page ground itself reads Admin's own paper and ink: dark-set
    // leakage showed up exactly here, as set-controlled bg-paper under
    // hardcoded dark text.
    expect(layout).toContain('bg-paper text-ink antialiased');
  });
});
