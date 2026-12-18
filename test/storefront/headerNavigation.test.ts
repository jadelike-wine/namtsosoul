import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import Header from '../../src/design/Header.astro';
import { buildShellModel, type ShellInput } from '../../src/features/storefront/shell';
import type { MenuItem } from '../../src/features/navigation/db';

const menuItem = (text: string, href: string): MenuItem =>
  ({ text, href, available: true }) as MenuItem;

const input = (overrides: Partial<ShellInput> = {}): ShellInput => ({
  storeName: 'My Shop',
  logoImageKey: null,
  imageBaseUrl: '',
  announcement: '',
  announcementHref: '',
  headerItems: [],
  footerItems: [],
  searchQuery: '',
  cartEnabled: true,
  accountsEnabled: false,
  ...overrides,
});

const renderHeader = async (overrides: Partial<ShellInput> = {}) => {
  const container = await AstroContainer.create();
  return container.renderToString(Header as never, {
    props: { model: buildShellModel(input(overrides)) },
  });
};

const hrefCount = (html: string, href: string) =>
  [...html.matchAll(/<a\b[^>]*href="([^"]+)"/g)].filter((match) => match[1] === href).length;

describe('the header shopping navigation', () => {
  it('adds a standalone Shop link to /products when there is no merchant menu', async () => {
    const html = await renderHeader();

    expect(html).toContain('href="/products"');
    expect(html).toContain('Shop');
    // No empty disclosure shell is created for the synthetic entry.
    expect(html).not.toContain('data-nav-disclosure');
    expect(html).toContain("aria-label=\"Primary\"");
  });

  it('localizes the standalone Shop link to 商店', async () => {
    const html = await renderHeader({ locale: 'zh-CN' });

    expect(html).toContain('aria-label="主导航"');
    expect(html).toContain('>商店<');
    expect(html).toContain('href="/products"');
  });

  it('adds Shop/商店 to the merchant navigation when /products is missing', async () => {
    const html = await renderHeader({
      headerItems: [menuItem('Home', '/'), menuItem('About', '/pages/about')],
    });

    // Inline row + mobile disclosure, plus the two merchant links in each.
    expect(hrefCount(html, '/products')).toBe(2);
    expect(hrefCount(html, '/pages/about')).toBe(2);
    expect(html).toContain('data-nav-disclosure');
    expect(html).not.toContain('header-shop-link');
  });

  it('does not duplicate an existing real /products link', async () => {
    const html = await renderHeader({
      headerItems: [menuItem('Shop', '/products'), menuItem('About', '/pages/about')],
    });

    expect(hrefCount(html, '/products')).toBe(2);
    expect(html.match(/>Shop</g)?.length).toBe(2);
  });

  it('treats a catalog link that points at / as not a /products link', async () => {
    const html = await renderHeader({
      headerItems: [menuItem('Shop', '/')],
    });

    // The merchant's own link stays (inline + disclosure), and the new real
    // /products entry joins it; the brand mark is the third "/" link.
    expect(hrefCount(html, '/')).toBe(3);
    expect(hrefCount(html, '/products')).toBe(2);
  });
});
