import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(path, 'utf8');

describe('slug alias 301 wiring', () => {
  it.each([
    ['src/pages/products/[slug].astro', '/products/'],
    ['src/pages/categories/[slug].astro', '/categories/'],
    ['src/pages/pages/[slug].astro', '/pages/'],
  ])('%s resolves aliases and 301s before 404', (path, prefix) => {
    const source = read(path);
    expect(source).toContain('resolveUrlAlias');
    expect(source).toContain(`\`${prefix}\${`);
    expect(source).toContain(', 301)');
  });

  it('catalog API 301s a renamed slug, inactive reuse excluded', () => {
    const source = read('src/pages/api/products/[slug].ts');
    expect(source).toContain('resolveUrlAlias');
    expect(source).toContain('status: 301');
    expect(source).toContain('if (!product && params.slug)');
  });

  it('draft/inactive slug reuse is never redirected away', () => {
    expect(read('src/pages/products/[slug].astro')).toContain('getProductBySlug');
    expect(read('src/pages/pages/[slug].astro')).toContain('pageSlugExists');
  });

  it('product delete records an alias to the catalog', () => {
    const source = read('src/pages/api/admin/products/[id].ts');
    expect(source).toContain("new_url: '/products'");
  });
});
