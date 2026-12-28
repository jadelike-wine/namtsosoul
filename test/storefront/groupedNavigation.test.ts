import { describe, expect, it } from 'vitest';
import { buildShellModel, type ShellInput } from '../../src/features/storefront/shell';
import type { Category } from '../../src/features/categories/db';
import { groupedNavigation, isCurrentPath } from '../../src/design/navigation';

const category = (slug: string, count: number, id = 1, parent: number | null = null): Category => ({
  id, slug, name: slug, parent_id: parent, product_count: count,
  public_id: null, image_key: null, description: null, created_at: '',
});
function navigation(categories: Category[], zh = false) {
  const model = buildShellModel({
    categories, headerItems: [], footerItems: [], storeName: 'Kailash Origin',
    logoImageKey: null, imageBaseUrl: '', announcement: '', announcementHref: '',
    searchQuery: '', cartEnabled: true, accountsEnabled: false,
  } satisfies ShellInput);
  return groupedNavigation(model.categoryLinks ?? [], zh);
}

describe('reference navigation with product-backed visibility', () => {
  it('hides empty children and their groups, then reveals and hides them as counts change', () => {
    const categories = [category('bracelets', 2), category('sky-minerals', 0, 2)];
    expect(navigation(categories).map((link) => link.text)).toEqual(['Shop', 'Categories']);
    const available = categories.map((c) => ({ ...c, product_count: 1 }));
    const materials = navigation(available).find((link) => link.text === 'Material Poetry');
    expect(materials?.dropdown?.columns[0].links).toEqual([
      { text: 'Sky Minerals', href: '/categories/sky-minerals' },
    ]);
    expect(navigation(available.map((c) => ({ ...c, product_count: 0 })))).toEqual([]);
  });

  it('uses populated descendants even when nested under an editorial parent', () => {
    const links = navigation([
      category('materials', 1), category('sacred-metals', 1, 2, 1),
      category('ritual-relics', 0, 3, 1),
    ]);
    const materials = links.find((link) => link.text === 'Material Poetry');
    expect(materials?.href).toBe('/categories/sacred-metals');
    expect(materials?.dropdown?.columns[0].links.map((link) => link.text)).toEqual(['Sacred Metals']);
  });

  it('hides empty Shop columns while retaining populated themes and localizing labels', () => {
    const links = navigation([category('turquoise', 1), category('protection', 1, 2)]);
    expect(links.map((link) => link.text)).toEqual(['Shop', 'Blessings by Intention']);
    expect(links[0].dropdown?.columns.map((column) => column.title)).toEqual(['Sacred Materials']);
    expect(navigation([category('compassion', 1)], true)[0].text).toBe('心之召唤');
  });

  it('does not infer availability from missing counts or drop a new merchant category', () => {
    const unknownCount = category('love', 0);
    delete unknownCount.product_count;
    expect(navigation([unknownCount])).toEqual([]);
    expect(navigation([category('new-collection', 1)])[1].dropdown?.columns[0].links[1].href)
      .toBe('/categories/new-collection');
  });
});

describe('isCurrentPath (aria-current matching)', () => {
  it('matches exact same-site paths, ignoring query and hash', () => {
    expect(isCurrentPath('/products', '/products')).toBe(true);
    expect(isCurrentPath('/products', '/products?sort=price')).toBe(true);
    expect(isCurrentPath('/pages/about#team', '/pages/about')).toBe(true);
    expect(isCurrentPath('/', '/')).toBe(true);
    expect(isCurrentPath('/products/', '/products')).toBe(true);
  });

  it('does not treat a section prefix as the current page', () => {
    expect(isCurrentPath('/products', '/products/some-bracelet')).toBe(false);
    expect(isCurrentPath('/', '/products')).toBe(false);
    expect(isCurrentPath('/categories/bracelets', '/categories/rings')).toBe(false);
  });

  it('never marks external or protocol-relative hrefs current', () => {
    expect(isCurrentPath('https://example.com/products', '/products')).toBe(false);
    expect(isCurrentPath('//example.com/products', '/products')).toBe(false);
    expect(isCurrentPath('mailto:service@kailashorigin.com', '/')).toBe(false);
  });
});
