import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level guardrail for the two footer constraints a rendered shell test
// cannot see once the StoreLanguageSelector's existing enhancement script is
// composed in: the footer itself adds no client script, and its social icons
// are inline SVG rather than an icon package.
const footer = readFileSync('src/design/Footer.astro', 'utf8');

describe('the footer source constraints', () => {
  it('adds no client-side script of its own', () => {
    expect(footer).not.toMatch(/<script\b/i);
    expect(footer).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it('uses inline SVG for its icon set instead of a third-party icon library', () => {
    const svgCount = (footer.match(/<svg\b/g) ?? []).length;
    const imports = [...footer.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);

    expect(svgCount).toBeGreaterThanOrEqual(4);
    expect(
      imports.some((specifier) =>
        /fontawesome|lucide|heroicons|tabler|phosphor|react-icons|iconify|feather/i.test(specifier),
      ),
    ).toBe(false);
  });

  it('keeps the footer link split pure and path-based in the frontmatter', () => {
    const frontmatter = footer.slice(footer.indexOf('---') + 3, footer.indexOf('---', 3));

    expect(frontmatter).toContain('const HELP_PATHS = new Set([');
    expect(frontmatter).toContain('function splitFooterLinks');
    for (const path of [
      '/pages/return-warranty',
      '/pages/shipping-payment',
      '/pages/terms-of-service',
      '/pages/privacy-policy',
    ]) {
      expect(frontmatter).toContain(`'${path}'`);
    }
    expect(frontmatter).toContain('return { helpLinks, infoLinks };');
  });
});
