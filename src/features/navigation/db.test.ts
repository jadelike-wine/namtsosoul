import { describe, it, expect } from 'vitest';
import {
  resolveMenuHref,
  toMenuItem,
  groupMenus,
  visibleItems,
  normalizeLabel,
  isLabelTooLong,
  isMenuLocation,
  isMenuTargetType,
  isSingleton,
  MENU_CAPS,
  MENU_ITEMS_SQL,
  MAX_MENU_LABEL,
  type MenuItemRow,
} from './db';

const row = (over: Partial<MenuItemRow> = {}): MenuItemRow => ({
  id: 1,
  public_id: 'nav_f4ks9tw2mh',
  location: 'header',
  target_type: 'page',
  target_id: 7,
  position: 0,
  label: null,
  parent_id: null,
  target_name: 'About',
  target_slug: 'about',
  available: 1,
  ...over,
});

describe('resolveMenuHref', () => {
  it('sends Home to the root', () => {
    expect(resolveMenuHref('home', null, null)).toBe('/');
    expect(resolveMenuHref('home', null, 'page:3')).toBe('/');
  });

  // / is the brand home; the catalog always lives at /products, taken over
  // or not. Reusing catalogPath keeps this rule in one place.
  it('sends Catalog to /products regardless of the home page', () => {
    expect(resolveMenuHref('catalog', null, null)).toBe('/products');
    expect(resolveMenuHref('catalog', null, 'page:3')).toBe('/products');
  });

  it('builds plural object routes from the slug', () => {
    expect(resolveMenuHref('page', 'about', null)).toBe('/pages/about');
    expect(resolveMenuHref('product', 'beanie', null)).toBe('/products/beanie');
    expect(resolveMenuHref('category', 'hats', null)).toBe('/categories/hats');
  });
});

describe('label fallback', () => {
  it('prefers an explicit label over the target name', () => {
    expect(toMenuItem(row({ label: 'Our story' }), null).text).toBe('Our story');
  });

  it('falls back to the target name when unset', () => {
    expect(toMenuItem(row(), null).text).toBe('About');
  });

  // Without singleton defaults in the query, COALESCE(NULL, NULL) renders an
  // empty <a> — a link that exists but cannot be seen or clicked.
  it('gives singletons a name so they never render empty', () => {
    const home = toMenuItem(
      row({ target_type: 'home', target_id: null, target_name: 'Home', target_slug: null }),
      null,
    );
    const catalog = toMenuItem(
      row({ target_type: 'catalog', target_id: null, target_name: 'Shop', target_slug: null }),
      null,
    );
    expect(home.text).toBe('Home');
    expect(catalog.text).toBe('Shop');
  });
});

describe('normalizeLabel', () => {
  it('stores blank input as NULL so COALESCE can fall back', () => {
    expect(normalizeLabel('')).toBeNull();
    expect(normalizeLabel('   ')).toBeNull();
    expect(normalizeLabel(null)).toBeNull();
    expect(normalizeLabel(undefined)).toBeNull();
  });

  it('trims and bounds the length', () => {
    expect(normalizeLabel('  Shop  ')).toBe('Shop');
    expect(normalizeLabel('x'.repeat(200))).toHaveLength(MAX_MENU_LABEL);
  });

  it('flags overlong labels for refusal instead of silent truncation', () => {
    expect(isLabelTooLong('x'.repeat(MAX_MENU_LABEL))).toBe(false);
    expect(isLabelTooLong('x'.repeat(MAX_MENU_LABEL + 1))).toBe(true);
    expect(isLabelTooLong(`  ${'x'.repeat(MAX_MENU_LABEL)}  `)).toBe(false);
    expect(isLabelTooLong('')).toBe(false);
    expect(isLabelTooLong(null)).toBe(false);
  });
});

describe('groupMenus', () => {
  it('splits locations and preserves order', () => {
    const menus = groupMenus(
      [
        row({ id: 1, location: 'header', position: 0, target_name: 'A' }),
        row({ id: 2, location: 'footer', position: 0, target_name: 'B' }),
        row({ id: 3, location: 'header', position: 1, target_name: 'C' }),
      ],
      null,
    );
    expect(menus.header.map((i) => i.text)).toEqual(['A', 'C']);
    expect(menus.footer.map((i) => i.text)).toEqual(['B']);
  });

  it('returns both menus even when empty', () => {
    expect(groupMenus([], null)).toEqual({ header: [], footer: [] });
  });

  it('attaches children to their top-level parent in position order', () => {
    const menus = groupMenus(
      [
        row({ id: 1, location: 'header', position: 0, target_name: 'Shop' }),
        row({ id: 10, location: 'header', position: 2, target_name: 'Second', parent_id: 1, target_type: 'category' }),
        row({ id: 11, location: 'header', position: 1, target_name: 'First', parent_id: 1, target_type: 'category' }),
        row({ id: 2, location: 'header', position: 1, target_name: 'About' }),
      ],
      null,
    );
    // Children never become top-level entries (the header cap counts only these).
    expect(menus.header.map((i) => i.text)).toEqual(['Shop', 'About']);
    expect(menus.header[0].children.map((i) => i.text)).toEqual(['First', 'Second']);
    expect(menus.header[1].children).toEqual([]);
  });

  it('drops an orphan child whose parent is outside the read', () => {
    const menus = groupMenus(
      [row({ id: 1, target_name: 'Shop' }), row({ id: 9, target_name: 'Stray', parent_id: 99 })],
      null,
    );
    expect(menus.header.map((i) => i.text)).toEqual(['Shop']);
    expect(menus.header[0].children).toEqual([]);
  });

  it('ignores a non-category child row', () => {
    const menus = groupMenus(
      [
        row({ id: 1, target_name: 'Shop' }),
        row({ id: 10, target_name: 'A page', target_type: 'page', parent_id: 1 }),
      ],
      null,
    );
    expect(menus.header[0].children).toEqual([]);
  });
});

describe('visibleItems', () => {
  it('drops unavailable targets rather than rendering dead links', () => {
    const items = groupMenus(
      [
        row({ id: 1, target_name: 'Live', available: 1 }),
        row({ id: 2, target_name: 'Draft', available: 0 }),
      ],
      null,
    ).header;
    expect(visibleItems(items).map((i) => i.text)).toEqual(['Live']);
  });

  it('drops a nameless item, which would render as an invisible link', () => {
    const items = groupMenus([row({ target_name: null, available: 1 })], null).header;
    expect(visibleItems(items)).toHaveLength(0);
  });

  it('filters children recursively and leaves the parent otherwise intact', () => {
    const items = groupMenus(
      [
        row({ id: 1, label: 'Shop', target_name: 'Shop', available: 1 }),
        row({ id: 10, target_name: 'Live child', available: 1, parent_id: 1, target_type: 'category' }),
        row({ id: 11, target_name: 'Deleted child', available: 0, parent_id: 1, target_type: 'category' }),
      ],
      null,
    ).header;
    const visible = visibleItems(items);
    expect(visible.map((i) => i.text)).toEqual(['Shop']);
    expect(visible[0].children.map((i) => i.text)).toEqual(['Live child']);
    // The input is not mutated — filtering is a pure projection.
    expect(items[0].children).toHaveLength(2);
  });

  it('hides category links whose subtree has no active products', () => {
    const items = groupMenus(
      [
        row({ id: 1, target_type: 'category', target_id: 10, target_name: 'Populated' }),
        row({ id: 2, target_type: 'category', target_id: 20, target_name: 'Empty' }),
      ],
      null,
    ).header;

    const visible = visibleItems(items, new Map([[10, 3], [20, 0]]));
    expect(visible.map((item) => item.text)).toEqual(['Populated']);
  });
});

describe('guards', () => {
  it('accepts only real locations and target types', () => {
    expect(isMenuLocation('header')).toBe(true);
    expect(isMenuLocation('sidebar')).toBe(false);
    expect(isMenuTargetType('category')).toBe(true);
    expect(isMenuTargetType('url')).toBe(false);
    // Object.prototype keys must not pass — `in` would have accepted these.
    expect(isMenuTargetType('toString')).toBe(false);
    expect(isMenuLocation('constructor')).toBe(false);
  });

  it('knows which targets are singletons', () => {
    expect(isSingleton('home')).toBe(true);
    expect(isSingleton('catalog')).toBe(true);
    expect(isSingleton('page')).toBe(false);
  });
});

describe('MENU_ITEMS_SQL', () => {
  // The read ceiling is what actually protects the hot path; the admin guard only
  // covers the one code path that honours it.
  it('bounds each location before joining, using the caps', () => {
    expect(MENU_ITEMS_SQL).toContain(`LIMIT ${MENU_CAPS.header}`);
    expect(MENU_ITEMS_SQL).toContain(`LIMIT ${MENU_CAPS.footer}`);
    // Both LIMITs must sit inside subqueries, not on the outer statement, or the
    // whole table is still read and ranked on every request.
    expect(MENU_ITEMS_SQL).toContain('UNION ALL');
    expect(MENU_ITEMS_SQL).toContain("location = 'header' AND parent_id IS NULL");
    expect(MENU_ITEMS_SQL).toContain("location = 'footer' AND parent_id IS NULL");
    expect(MENU_ITEMS_SQL.trimEnd().endsWith('mi.position, mi.id')).toBe(true);
  });

  it('reads children only for the bounded top-level parents, never against the cap', () => {
    // The cap ranks top-level rows only; children are scoped to those parents
    // so an orphan or a large dropdown cannot widen the storefront hot-path read.
    expect(MENU_ITEMS_SQL).toContain(
      "mi.parent_id IN (SELECT id FROM bounded) AND mi.target_type = 'category'",
    );
    // Selecting parent_id is what lets groupMenus attach the rows.
    expect(MENU_ITEMS_SQL).toContain('mi.parent_id,');
  });

  it('keeps the header cap at what a single header row can hold', () => {
    expect(MENU_CAPS.header).toBeLessThanOrEqual(6);
    expect(MENU_CAPS.footer).toBe(50); // matches MAX_FOOTER_PAGE_LINKS: seed is lossless
  });
});
