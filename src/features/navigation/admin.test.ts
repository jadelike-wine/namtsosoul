import { describe, it, expect } from 'vitest';
import {
  childParentChoices,
  indentedCategoryOptions,
  unavailableReason,
  TARGET_TYPE_LABELS,
} from './admin';
import type { MenuItem } from './db';
import type { CategoryOption } from '../categories/db';

const item = (over: Partial<MenuItem> = {}): MenuItem => ({
  id: 1,
  publicId: 'nav_0123456789',
  location: 'header',
  targetType: 'category',
  targetId: 5,
  position: 0,
  label: null,
  text: 'Shop',
  targetName: 'Shop',
  href: '/categories/shop',
  available: true,
  targetExists: true,
  children: [],
  ...over,
});

describe('childParentChoices', () => {
  it('offers top-level category, page and product items that can be addressed', () => {
    const choices = childParentChoices([
      item({ publicId: 'nav_aaaaaaaaaa', text: 'Shop' }),
      item({ publicId: 'nav_bbbbbbbbbb', text: 'About', targetType: 'page', targetId: 3 }),
      item({ publicId: 'nav_cccccccccc', text: 'Gift', targetType: 'product', targetId: 9 }),
    ]);
    expect(choices.map((c) => c.value)).toEqual([
      'nav_aaaaaaaaaa',
      'nav_bbbbbbbbbb',
      'nav_cccccccccc',
    ]);
    expect(choices.map((c) => c.text)).toEqual(['Shop', 'About', 'Gift']);
  });

  it('excludes the Home/Catalog singletons and rows without a public ID', () => {
    const choices = childParentChoices([
      item({ publicId: 'nav_home000000', text: 'Home', targetType: 'home', targetId: null }),
      item({ publicId: 'nav_cat0000000', text: 'Catalog', targetType: 'catalog', targetId: null }),
      item({ publicId: null, text: 'Legacy row' }),
      item({ publicId: 'nav_ok00000000', text: 'Shop' }),
    ]);
    expect(choices.map((c) => c.value)).toEqual(['nav_ok00000000']);
  });

  it('keeps the order it is given and names the location', () => {
    const choices = childParentChoices([
      item({ publicId: 'nav_aaaaaaaaaa', location: 'header' }),
      item({ publicId: 'nav_bbbbbbbbbb', location: 'footer' }),
    ]);
    expect(choices.map((c) => c.location)).toEqual(['header', 'footer']);
  });
});

describe('indentedCategoryOptions', () => {
  const option = (over: Partial<CategoryOption>): CategoryOption => ({
    id: 1,
    public_id: 'cat_aaaaaaaaaa',
    name: 'Category',
    slug: 'category',
    depth: 0,
    ...over,
  });

  it('indents each option with NBSP pairs per depth and keeps the tree order', () => {
    const out = indentedCategoryOptions([
      option({ public_id: 'cat_root000000', name: 'Root', depth: 0 }),
      option({ public_id: 'cat_child00000', name: 'Child', depth: 1 }),
      option({ public_id: 'cat_grand00000', name: 'Grandchild', depth: 2 }),
    ]);
    expect(out).toEqual([
      { value: 'cat_root000000', text: 'Root' },
      { value: 'cat_child00000', text: '\u00A0\u00A0Child' },
      { value: 'cat_grand00000', text: '\u00A0\u00A0\u00A0\u00A0Grandchild' },
    ]);
  });

  it('leaves out rows that cannot be submitted', () => {
    const out = indentedCategoryOptions([option({ public_id: null })]);
    expect(out).toEqual([]);
  });
});

describe('menu labels', () => {
  it('names every target type and explains each unavailable state', () => {
    expect(Object.keys(TARGET_TYPE_LABELS).sort()).toEqual([
      'catalog',
      'category',
      'home',
      'page',
      'product',
    ]);
    expect(unavailableReason(item({ available: false, targetExists: false }))).toBe(
      'Target no longer exists',
    );
    expect(
      unavailableReason(
        item({ available: false, targetExists: true, targetType: 'page' }),
      ),
    ).toBe('Draft — hidden on the storefront');
  });
});
