import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import Header from '../../src/design/Header.astro';
import Footer from '../../src/design/Footer.astro';
import AltHeader from './fixtures/shell/AltHeader.astro';
import StoreNav from '../../src/features/storefront/controls/StoreNav.astro';
import { buildShellModel, type ShellInput } from '../../src/features/storefront/shell';
import type { MenuItem } from '../../src/features/navigation/db';
import type { Category } from '../../src/features/categories/db';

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

/** Navigation landmarks with a non-empty accessible name. The NAME is the
 *  design's to choose — "Primary", "Main", "Shop" are all fine — but an
 *  unlabelled set of landmarks is not, so this asserts the property rather than
 *  the string. */
const labelledNavs = (html: string) =>
  [...html.matchAll(/<nav\b[^>]*aria-label="([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean);

const navCount = (html: string) => (html.match(/<nav\b/g) ?? []).length;

const render = async (component: unknown, model: unknown) => {
  const container = await AstroContainer.create();
  // No request, no locals: the shell renders on checkout and the pay page, so
  // it must never depend on anything the model does not carry.
  return container.renderToString(component as never, { props: { model } });
};

describe('buildShellModel', () => {
  it('falls back to the store name when there is no logo', () => {
    expect(buildShellModel(input()).logo).toBeNull();
  });

  it('resolves a logo key into a URL, never leaving the key exposed', () => {
    const { logo } = buildShellModel(
      input({ logoImageKey: 'media/logo.png', imageBaseUrl: 'https://img.example.com' }),
    );

    expect(logo?.src).toBe('https://img.example.com/media/logo.png');
    expect(logo?.alt).toBe('My Shop');
    // Above the fold on every route, so never lazy.
    expect(logo?.priority).toBe(true);
  });

  it('treats an empty announcement as absent, not as empty markup', () => {
    expect(buildShellModel(input()).announcement).toBeNull();
    expect(buildShellModel(input({ announcement: 'Free shipping' })).announcement).toEqual({
      text: 'Free shipping',
      href: null,
    });
  });

  it('treats a whitespace-only announcement as absent and trims real text', () => {
    expect(buildShellModel(input({ announcement: '   ' })).announcement).toBeNull();
    expect(buildShellModel(input({ announcement: '  Sale  ', announcementHref: ' /sale ' })).announcement).toEqual({
      text: 'Sale',
      href: '/sale',
    });
  });

  it('normalizes an empty announcement link to null', () => {
    const model = buildShellModel(input({ announcement: 'Sale', announcementHref: '' }));

    expect(model.announcement?.href).toBeNull();
  });

  it('carries the initial cart count from the mirror cookie, clamped to zero', () => {
    expect(buildShellModel(input()).cart.count).toBe(0);
    expect(buildShellModel(input({ cartCount: 3 })).cart.count).toBe(3);
    expect(buildShellModel(input({ cartCount: -4 })).cart.count).toBe(0);
    expect(buildShellModel(input({ cartCount: Number.NaN })).cart.count).toBe(0);
  });

  it('carries the interface language and local return path for the footer picker', () => {
    const model = buildShellModel(
      input({ locale: 'zh-CN', returnTo: '/search?q=tea&page=2' }),
    );

    expect(model.locale).toBe('zh-CN');
    expect(model.returnTo).toBe('/search?q=tea&page=2');
    // Callers without request state (and older templates) still get safe defaults.
    expect(buildShellModel(input()).locale).toBe('en');
    expect(buildShellModel(input()).returnTo).toBe('/');
  });
});

describe('the store-owned header', () => {
  it('renders the store name as the fallback wordmark when no admin logo is set', async () => {
    const html = await render(Header, buildShellModel(input()));

    expect(html).toMatch(/<span class="brand-wordmark"[^>]*>My Shop<\/span>/);
    expect(html).not.toContain('<img');
  });

  it('prefers the configured logo over the text fallback', async () => {
    const html = await render(
      Header,
      buildShellModel(input({ logoImageKey: 'media/logo.png' })),
    );

    expect(html).toContain('src="/images/media/logo.png"');
    expect(html).toContain('alt="My Shop"');
    expect(html).not.toContain('brand-wordmark');
  });

  it('keeps the cart hooks the drawer script depends on', async () => {
    const html = await render(Header, buildShellModel(input({ cartEnabled: true })));

    // The script fails soft when these disappear, so losing them breaks the
    // drawer silently. That is why they are asserted rather than eyeballed.
    expect(html).toContain('data-cart-open');
    expect(html).toContain('data-cart-count-label');
  });

  it('drops the cart entirely when the store is browse-only', async () => {
    const html = await render(Header, buildShellModel(input({ cartEnabled: false })));

    expect(html).not.toContain('data-cart-open');
    expect(html).not.toContain('data-cart-count-label');
  });

  it('lets a template style both navigation roots', async () => {
    // StoreNav renders an inline row and a disclosure at different breakpoints,
    // so a single class prop could only ever reach one of them.
    const container = await AstroContainer.create();
    const html = await container.renderToString(StoreNav as never, {
      props: {
        links: [{ text: 'About', href: '/pages/about' }],
        class: 'custom-inline',
        disclosureClass: 'custom-disclosure',
      },
    });

    expect(html).toContain('custom-inline');
    expect(html).toContain('custom-disclosure');
    expect(html).toContain('data-nav-disclosure');
  });

  it('shows the mobile disclosure only when there is navigation to disclose', async () => {
    const without = await render(Header, buildShellModel(input()));
    const withLinks = await render(
      Header,
      buildShellModel(input({ headerItems: [menuItem('About', '/pages/about')] })),
    );

    expect(without).not.toContain('data-nav-disclosure');
    expect(withLinks).toContain('data-nav-disclosure');
    expect(withLinks).toContain('<details');
    expect(withLinks).toContain('aria-label="Menu"');
  });

  it('keeps navigation usable without JavaScript', async () => {
    const html = await render(
      Header,
      buildShellModel(input({ headerItems: [menuItem('About', '/pages/about')] })),
    );

    // A native <details>/<summary> carries the disclosure role and expanded
    // state on its own. A checkbox or a script-driven menu would not.
    expect(html).toContain('<summary');
    expect(html).not.toContain('type="checkbox"');
    // Both the inline row and the disclosure list the link, so it is reachable
    // at every width even with scripts blocked.
    expect(html.match(/href="\/pages\/about"/g)?.length).toBe(2);
  });

  it('folds the policy quick links into a one-line brand dropdown', async () => {
    const html = await render(
      Header,
      buildShellModel(
        input({
          footerItems: [
            menuItem('Privacy Policy', '/pages/privacy-policy'),
            menuItem('Contact Us', '/pages/contact'),
            menuItem('About Us', '/pages/about'),
            menuItem('Shipping & Payment', '/pages/shipping-payment'),
            menuItem('Return & Warranty', '/pages/return-warranty'),
          ],
        }),
      ),
    );

    // No second deck: the links live in the primary row's brand dropdown
    // (desktop panel + mobile disclosure), trigger pointing at About.
    expect(html).not.toContain('data-quick-links');
    expect(html).toContain('Our Brand');
    for (const href of ['/pages/about', '/pages/shipping-payment', '/pages/return-warranty', '/pages/contact']) {
      expect(html.match(new RegExp(`href="${href}"`, 'g'))?.length).toBeGreaterThanOrEqual(2);
    }
    // One labelled primary landmark, not a separate quick-links nav.
    expect(labelledNavs(html)).toEqual(['Primary']);
  });

  it('spans the full header width with competitor-sized icons', async () => {
    const html = await render(Header, buildShellModel(input({ announcement: 'Sale' })));

    // Full-bleed like the hero: no centred max-width column narrowing
    // the bar. Logo/icons sit at the edges with symmetric gutters
    // measured on the competitor: ~52px at 1920px desktop, scaling
    // down proportionally (24px tablet, 16px phone).
    expect(html).not.toContain('max-w-6xl');
    expect(html).toContain('xl:px-[52px]');
    expect(html).toContain('px-4 py-2.5');
    expect(html).toContain('sm:px-6');
    // Search/cart glyphs are 28px (h-7) inside 44px hit boxes.
    expect(html.match(/class="h-7 w-7"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html.match(/h-11 w-11/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('never invents a brand dropdown for pages the merchant has not published', async () => {
    const html = await render(
      Header,
      buildShellModel(
        input({
          headerItems: [menuItem('About', '/pages/about')],
          footerItems: [menuItem('Terms of Service', '/pages/terms-of-service')],
        }),
      ),
    );

    expect(html).not.toContain('Our Brand');
    expect(html).not.toContain('data-quick-links');
  });

  it('localizes the brand dropdown from the shell locale', async () => {
    const html = await render(
      Header,
      buildShellModel(
        input({
          locale: 'zh-CN',
          footerItems: [
            menuItem('About Us', '/pages/about'),
            menuItem('Shipping & Payment', '/pages/shipping-payment'),
            menuItem('Return & Warranty', '/pages/return-warranty'),
            menuItem('Contact Us', '/pages/contact'),
          ],
        }),
      ),
    );

    for (const label of ['品牌', '品牌故事', '配送与支付', '退换与保修', '联系我们']) {
      expect(html).toContain(label);
    }
  });

  it('marks the header as hero-overlay only when asked', async () => {
    const model = buildShellModel(input({ announcement: 'Sale' }));
    const plain = await render(Header, model);
    const container = await AstroContainer.create();
    const overlay = await container.renderToString(Header as never, {
      props: { model, overHero: true },
    });

    expect(plain).not.toContain('site-header--overlay');
    expect(overlay).toContain('site-header--overlay');
    expect(overlay).toContain('header-sticky--overlay');
    // Announcement rides inside the sticky stack in both states.
    expect(overlay.indexOf('data-announcement')).toBeGreaterThan(
      overlay.indexOf('header-sticky'),
    );
    expect(overlay.indexOf('data-announcement')).toBeLessThan(
      overlay.indexOf('data-site-header'),
    );
  });

  it('keeps the search form a real GET form with the q field', async () => {
    const html = await render(Header, buildShellModel(input({ searchQuery: 'tee' })));

    expect(html).toContain('method="GET"');
    expect(html).toContain('action="/search"');
    expect(html).toContain('name="q"');
    expect(html).toContain('value="tee"');
    expect(html).toContain('role="search"');
    expect(html).toContain('aria-label="Search products"');
  });

  it('renders the announcement link only when one is set', async () => {
    const plain = await render(Header, buildShellModel(input({ announcement: 'Sale' })));
    const linked = await render(
      Header,
      buildShellModel(input({ announcement: 'Sale', announcementHref: '/products' })),
    );

    expect(plain).toContain('Sale');
    expect(linked).toContain('href="/products"');
  });

  it('renders the account destination when accounts are on', async () => {
    // Every other header test runs with accounts off, so without this a store
    // could delete the account link entirely and the suite would stay green.
    const off = await render(Header, buildShellModel(input({ accountsEnabled: false })));
    const on = await render(Header, buildShellModel(input({ accountsEnabled: true })));

    expect(off).not.toContain('href="/account"');
    expect(on).toContain('href="/account"');
  });

  it('keeps every destination reachable with all of them enabled at once', async () => {
    const html = await render(
      Header,
      buildShellModel(
        input({
          accountsEnabled: true,
          cartEnabled: true,
          headerItems: [menuItem('About', '/pages/about')],
        }),
      ),
    );

    for (const href of ['/account', '/cart', '/pages/about']) {
      expect(html).toContain(`href="${href}"`);
    }
    // Search is REACHABLE, not necessarily a link. The default hides its input
    // below `sm` and adds a link for small screens; a design with an
    // always-visible field satisfies the same contract through the form action
    // alone. Asserting the link would have pinned the default's composition.
    expect(html).toMatch(/(href|action)="\/search"/);
    {
    }
  });

  it('orders the three store controls account → search → cart', async () => {
    // The reference header puts account first, then search, then the bag. All
    // three are icon-only in the default design, so their hooks are what pins
    // the order rather than their visible labels.
    const html = await render(
      Header,
      buildShellModel(input({ accountsEnabled: true, cartEnabled: true })),
    );

    const account = html.indexOf('href="/account"');
    const search = html.indexOf('data-search-toggle');
    const cart = html.indexOf('data-cart-open');

    expect(account).toBeGreaterThan(-1);
    expect(search).toBeGreaterThan(account);
    expect(cart).toBeGreaterThan(search);
  });

  it('gives every icon-only control an accessible name and one shared icon geometry', async () => {
    const html = await render(
      Header,
      buildShellModel(input({ accountsEnabled: true, cartEnabled: true })),
    );

    expect(html).toContain('sr-only">Account<');
    expect(html).toContain('sr-only">Search<');
    expect(html).toContain('sr-only">Cart<');
    // One 24-unit grid, 28px rendered, 1.5 stroke across all three icons.
    expect(html.match(/viewBox="0 0 24 24"/g)?.length).toBe(3);
    expect(html.match(/stroke-width="1.5"/g)?.length).toBe(3);
    expect(html.match(/class="h-7 w-7"/g)?.length).toBe(3);
  });

  it('shows the initial cart count and hides a zero badge', async () => {
    const withItems = await render(Header, buildShellModel(input({ cartCount: 3 })));
    const empty = await render(Header, buildShellModel(input({ cartCount: 0 })));

    expect(withItems).toMatch(/data-cart-count-label[^>]*>3</);
    expect(withItems).toMatch(/data-cart-count-label[^>]*aria-live="polite"/);
    expect(withItems).not.toMatch(/data-cart-count-label[^>]*hidden/);
    expect(empty).toMatch(/data-cart-count-label[^>]*hidden/);
    expect(empty).not.toMatch(/data-cart-count-label[^>]*>\d/);
  });

  it('caps the rendered badge at 99+', async () => {
    const html = await render(Header, buildShellModel(input({ cartCount: 140 })));

    expect(html).toMatch(/data-cart-count-label[^>]*>99\+</);
  });

  it('makes the search icon a link to /search that opens a panel when JS is available', async () => {
    const html = await render(Header, buildShellModel(input({ searchQuery: 'tee' })));

    // Progressive enhancement: with JS off this anchor IS the fallback and
    // lands on the search page; the panel starts hidden so it never affects
    // the no-JS baseline. `aria-expanded` is added by the enhancement script
    // (a plain link is not a disclosure), so the SSR markup stays free of it.
    expect(html).toMatch(
      /<a[^>]*href="\/search"[^>]*data-search-toggle[^>]*aria-controls="site-search-panel"/,
    );
    expect(html).not.toContain('aria-expanded');
    expect(html).toMatch(/<div[^>]*data-search-panel[^>]*hidden/);
    expect(html).toContain('aria-label="Close search"');
    // The panel's form is the same GET search the page uses.
    expect(html).toContain('name="q"');
    expect(html).toContain('value="tee"');
  });

  it('gives every navigation landmark a non-empty accessible name', async () => {
    const html = await render(
      Header,
      buildShellModel(input({ headerItems: [menuItem('About', '/pages/about')] })),
    );

    expect(navCount(html)).toBeGreaterThan(0);
    expect(labelledNavs(html).length).toBe(navCount(html));
  });
});

describe('the store-owned footer', () => {
  const footerOf = (html: string) =>
    html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
  const anchorsOf = (html: string) =>
    [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>/g)].map((match) => ({
      href: match[1],
      tag: match[0],
    }));
  const hrefsIn = (html: string) => anchorsOf(html).map(({ href }) => href);
  const navByLabel = (html: string, label: string) => {
    const labelAt = html.indexOf(`aria-label="${label}"`);
    if (labelAt === -1) return '';
    const openAt = html.lastIndexOf('<nav', labelAt);
    const closeAt = html.indexOf('</nav>', labelAt);
    return openAt === -1 || closeAt === -1 ? '' : html.slice(openAt, closeAt);
  };
  const allFooterPages = [
    menuItem('Return & Warranty', '/pages/return-warranty'),
    menuItem('Shipping & Payment', '/pages/shipping-payment'),
    menuItem('Terms of Service', '/pages/terms-of-service'),
    menuItem('Privacy Policy', '/pages/privacy-policy'),
    menuItem('About Us', '/pages/about'),
    menuItem('Contact Us', '/pages/contact'),
    menuItem('Track Your Package', '/pages/track-order'),
  ];

  it('shows the brand intro, contact details and merchant links', async () => {
    const html = await render(
      Footer,
      buildShellModel(input({ footerItems: [menuItem('Privacy', '/pages/privacy')] })),
    );

    expect(html).toContain('My Shop');
    expect(html).toContain('kailashorigin draws on Tibetan inspiration');
    expect(html).not.toContain('Namtsosoul');
    expect(html).toContain('everyday blessings');
    expect(html).toContain('href="/pages/privacy"');
    expect(html).toContain('href="mailto:service@kailashorigin.com?subject=Question%20for%20Kailash%20Origin"');
    expect(html).toContain('service@kailashorigin.com');
    expect(html).not.toContain('enovamotion.com');
    expect(html).toContain('Mon - Fri 10:00 – 19:00 (Beijing Time, GMT+8)');
    expect(html).toContain('We aim to reply within 24–48 hours on business days.');
    // Labelled, but the label itself belongs to the design.
    expect(navCount(html)).toBe(1);
    expect(labelledNavs(html).length).toBe(1);
  });

  it('omits the footer nav entirely when there are no links', async () => {
    const html = await render(Footer, buildShellModel(input()));

    expect(navCount(html)).toBe(0);
    // The contact column is content, not a nav, and still renders without links.
    expect(html).toContain('mailto:service@kailashorigin.com');
  });

  it('renders the language picker inside the footer, never as a second row below it', async () => {
    const html = await render(Footer, buildShellModel(input()));
    const footer = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));

    expect(footer).toContain('data-language-selector');
    expect(html.indexOf('data-language-selector')).toBeLessThan(html.indexOf('</footer>'));
  });

  it('hosts utility controls in the footer baseline row, beside the language picker', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(Footer, {
      props: { model: buildShellModel(input()) },
      slots: { default: '<button type="button" data-test-utility>Cookie settings</button>' },
    });
    const footer = footerOf(html);
    const utilityAt = footer.indexOf('data-test-utility');
    const languageAt = footer.indexOf('data-language-selector');

    expect(utilityAt).toBeGreaterThan(footer.indexOf('border-t border-line pt-6'));
    expect(utilityAt).toBeLessThan(languageAt);
    expect(languageAt).toBeLessThan(html.indexOf('</footer>'));
  });

  it('shows the current year, store name and copyright without inventing policy links', async () => {
    const year = new Date().getFullYear();
    const html = await render(Footer, buildShellModel(input()));

    expect(html).toContain(`${year} My Shop. All rights reserved.`);
    expect(html).not.toContain('/pages/');
    expect(html).not.toContain('<nav');
  });

  it('localizes the footer headings and labels for Chinese', async () => {
    const html = await render(
      Footer,
      buildShellModel(
        input({
          locale: 'zh-CN',
          returnTo: '/pages/about?from=footer',
          footerItems: [
            menuItem('Return & Warranty', '/pages/return-warranty'),
            menuItem('Shipping & Payment', '/pages/shipping-payment'),
            menuItem('About Us', '/pages/about'),
            menuItem('Contact Us', '/pages/contact'),
            menuItem('Track Your Package', '/pages/track-order'),
            menuItem('Wholesale', '/pages/wholesale'),
          ],
        }),
      ),
    );

    expect(html).toContain('帮助与政策');
    expect(html).toContain('品牌与信息');
    expect(html).toContain('联系我们');
    expect(html).toContain('藏地灵感');
    expect(html).toContain('kailashorigin 源自藏地灵感');
    expect(html).not.toContain('Namtsosoul');
    expect(html).toContain('工作日 24–48 小时内回复');
    expect(html).toContain('周一至周五 10:00 – 19:00（北京时间，GMT+8）');
    expect(html).not.toContain('Mon - Fri 10:00 – 19:00 (Beijing Time, GMT+8)');
    // Known store pages localize even when the menu/page titles are English;
    // merchant-authored links outside that set keep their own text.
    expect(html).toContain('退换与保修');
    expect(html).toContain('配送与支付');
    expect(html).toContain('关于我们');
    expect(html).toContain('追踪包裹');
    expect(html).not.toContain('>Return &amp; Warranty<');
    expect(html).not.toContain('>About Us<');
    expect(html).not.toContain('>Track Your Package<');
    expect(html).toContain('>Wholesale<');
    expect(html).toContain('保留所有权利');
    expect(html).not.toContain('>HELP<');
    expect(html).not.toContain('>INFORMATION<');
    expect(html).not.toContain('>CONTACT US<');
    expect(html).toContain('aria-label="帮助与政策导航"');
    expect(html).toContain('aria-label="品牌与信息导航"');
    expect(html).toContain('语言');
    expect(html).toContain('value="zh-CN"');
    expect(html).toMatch(/value="zh-CN"[^>]*aria-current="true"/);
    expect(html).not.toMatch(/value="en"[^>]*aria-current="true"/);
    expect(html).toContain('name="returnTo" value="/pages/about?from=footer"');
  });

  it('marks the current English option and keeps the query in the return path', async () => {
    const html = await render(
      Footer,
      buildShellModel(
        input({
          returnTo: '/search?q=tea&page=2',
          footerItems: [
            menuItem('Privacy Policy', '/pages/privacy-policy'),
            menuItem('Track Your Package', '/pages/track-order'),
          ],
        }),
      ),
    );

    expect(html).toContain('HELP');
    expect(html).toContain('INFORMATION');
    expect(html).toContain('CONTACT US');
    expect(html).toContain('aria-label="Help and policies navigation"');
    expect(html).toContain('aria-label="Information navigation"');
    expect(html).toContain('We aim to reply within 24–48 hours on business days.');
    expect(html).toMatch(/value="en"[^>]*aria-current="true"/);
    expect(html).not.toMatch(/value="zh-CN"[^>]*aria-current="true"/);
    expect(html).toContain('name="returnTo" value="/search?q=tea&amp;page=2"');
  });

  it('lays out four columns with the required responsive grid', async () => {
    const html = await render(
      Footer,
      buildShellModel(input({ footerItems: allFooterPages })),
    );
    const footer = footerOf(html);

    expect(footer).toContain('border-t border-line bg-surface');
    expect(footer).toContain(
      'class="grid gap-10 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1.2fr] lg:gap-12"',
    );
    // Order is part of the four-column reading order.
    const brandAt = footer.indexOf('href="/"');
    const helpAt = footer.indexOf('>HELP</h2>');
    const infoAt = footer.indexOf('>INFORMATION</h2>');
    const contactAt = footer.indexOf('>CONTACT US</h2>');
    expect(brandAt).toBeGreaterThanOrEqual(0);
    expect(helpAt).toBeGreaterThan(brandAt);
    expect(infoAt).toBeGreaterThan(helpAt);
    expect(contactAt).toBeGreaterThan(infoAt);
  });

  it('splits only the four policy paths into HELP and preserves order in both groups', async () => {
    const html = await render(
      Footer,
      buildShellModel(
        input({
          footerItems: [
            menuItem('Track Your Package', '/pages/track-order'),
            menuItem('Return & Warranty', '/pages/return-warranty'),
            menuItem('Shipping & Payment', '/pages/shipping-payment'),
            menuItem('Wholesale', '/pages/wholesale'),
            menuItem('Terms of Service', '/pages/terms-of-service'),
            menuItem('About kailashorigin', '/pages/about'),
            menuItem('Privacy Policy', '/pages/privacy-policy'),
            menuItem('Contact Us', '/pages/contact'),
          ],
        }),
      ),
    );

    const helpNav = navByLabel(html, 'Help and policies navigation');
    const infoNav = navByLabel(html, 'Information navigation');
    expect(hrefsIn(helpNav)).toEqual([
      '/pages/return-warranty',
      '/pages/shipping-payment',
      '/pages/terms-of-service',
      '/pages/privacy-policy',
      '/pages/return-warranty',
      '/pages/shipping-payment',
      '/pages/terms-of-service',
      '/pages/privacy-policy',
    ]);
    expect(hrefsIn(infoNav)).toEqual([
      '/pages/track-order',
      '/pages/wholesale',
      '/pages/about',
      '/pages/contact',
      '/pages/track-order',
      '/pages/wholesale',
      '/pages/about',
      '/pages/contact',
    ]);
  });

  it('provides closed native disclosures on mobile and visible desktop links without JavaScript', async () => {
    const html = await render(Footer, buildShellModel(input({ footerItems: allFooterPages })));
    const help = navByLabel(html, 'Help and policies navigation');
    const info = navByLabel(html, 'Information navigation');
    for (const nav of [help, info]) {
      expect(nav).toMatch(/<details class="footer-disclosure md:hidden"/);
      expect(nav).not.toMatch(/<details[^>]*\sopen(?:\s|>)/);
      expect(nav).toContain('<summary');
      expect(nav).toContain('hidden md:block');
    }
  });

  it('omits an empty HELP column without dropping INFORMATION', async () => {
    const html = await render(
      Footer,
      buildShellModel(input({ footerItems: [menuItem('About Us', '/pages/about')] })),
    );

    expect(navCount(html)).toBe(1);
    expect(html).not.toContain('aria-label="Help and policies navigation"');
    expect(html).not.toContain('>HELP<');
    expect(html).toContain('>INFORMATION<');
    expect(html).toContain('href="/pages/about"');
    expect(html).toContain('mailto:service@kailashorigin.com');
  });

  it('omits an empty INFORMATION column without dropping HELP', async () => {
    const html = await render(
      Footer,
      buildShellModel(
        input({ footerItems: [menuItem('Return & Warranty', '/pages/return-warranty')] }),
      ),
    );

    expect(navCount(html)).toBe(1);
    expect(html).not.toContain('aria-label="Information navigation"');
    expect(html).not.toContain('>INFORMATION<');
    expect(html).toContain('>HELP<');
    expect(html).toContain('href="/pages/return-warranty"');
    expect(html).toContain('mailto:service@kailashorigin.com');
  });

  it('keeps every footer link at least 44px tall on the required theme tokens', async () => {
    const html = await render(
      Footer,
      buildShellModel(input({ footerItems: allFooterPages })),
    );
    const footer = footerOf(html);
    const anchors = anchorsOf(footer);
    const expectedHrefs = [
      ...allFooterPages.map((link) => link.href),
      'mailto:service@kailashorigin.com?subject=Question%20for%20Kailash%20Origin',
    ];

    for (const href of expectedHrefs) {
      const anchor = anchors.find((candidate) => candidate.href === href);
      expect(anchor, `missing footer link ${href}`).toBeDefined();
      expect(anchor!.tag).toContain('inline-flex min-h-11 items-center');
      expect(anchor!.tag).toContain('hover:text-brand');
    }
    expect(footer).toContain('bg-surface');
    expect(footer).toContain('border-line');
    expect(footer).toContain('text-ink');
    expect(footer).toContain('text-muted');
    expect(footer).toContain('text-faint');
  });

  it('renders the configured logo in the brand link and falls back to the store name', async () => {
    const withLogo = footerOf(
      await render(
        Footer,
        buildShellModel(input({ logoImageKey: 'media/logo.png', footerItems: allFooterPages })),
      ),
    );
    expect(withLogo).toContain('href="/"');
    expect(withLogo).toContain('src="/images/media/logo.png"');
    expect(withLogo).toContain('alt="My Shop"');
    expect(withLogo).not.toContain('<span class="block">My Shop</span>');

    const withoutLogo = footerOf(await render(Footer, buildShellModel(input())));
    expect(withoutLogo).not.toContain('<img');
    expect(withoutLogo).toMatch(/<span class="block"[^>]*>My Shop<\/span>/);
  });

  it('omits social links until brand profiles are configured', async () => {
    const footer = footerOf(await render(Footer, buildShellModel(input())));

    // No invented profiles and no empty/dead anchor placeholders.
    expect(footer).not.toContain('aria-label="Social media"');
    expect(footer).not.toContain('href=""');
    expect(footer).not.toContain('href="#"');
    expect(footer).not.toContain('target="_blank"');
  });
});

describe('an independently authored shell', () => {
  it('satisfies the same model with different structure', async () => {
    const model = buildShellModel(
      input({
        announcement: 'Free shipping',
        headerItems: [menuItem('About', '/pages/about')],
        accountsEnabled: true,
      }),
    );
    const html = await render(AltHeader, model);

    expect(html).toContain('alt-shell');
    expect(html).toContain('Free shipping');
    // Same model field, different structure: this shell gives account its own
    // element and class rather than the default's inline nav link.
    expect(html).toContain('alt-shell__account');
    // Behavior-bearing hooks survive a completely different composition,
    // because they live in the controls rather than in the template.
    expect(html).toContain('data-cart-open');
    expect(html).toContain('data-nav-disclosure');
  });
});

describe('header mega menu', () => {
  const category = (
    over: Partial<Category> & { id: number; name: string; slug: string },
  ): Category => ({
    parent_id: null,
    public_id: null,
    image_key: null,
    description: null,
    created_at: '2026-01-01',
    ...over,
  });

  const child = (id: number, text: string, targetId: number): MenuItem => ({
    ...menuItem(text, `/categories/${text.toLowerCase().replace(/\s+/g, '-')}`),
    id,
    targetType: 'category',
    targetId,
  });

  const categories: Category[] = [
    category({ id: 1, name: 'Himalayan Style', slug: 'himalayan-style' }),
    category({ id: 2, name: 'Malas', slug: 'malas', parent_id: 1 }),
    category({ id: 3, name: 'Mala Bracelets', slug: 'mala-bracelets', parent_id: 2 }),
    category({ id: 4, name: 'Sacred Materials', slug: 'sacred-materials' }),
    category({ id: 5, name: 'Clear Quartz', slug: 'clear-quartz', parent_id: 4 }),
    category({
      id: 6,
      name: 'Shop',
      slug: 'shop',
      image_key: 'media/shop-hero.jpg',
      description: 'Everything in the shop.',
    }),
  ];

  const shop = (over: Partial<MenuItem> = {}): MenuItem => ({
    ...menuItem('Shop', '/categories/shop'),
    id: 1,
    targetType: 'category',
    targetId: 6,
    targetName: 'Shop',
    children: [child(2, 'Malas', 2), child(3, 'Mala Bracelets', 3), child(6, 'Clear Quartz', 5)],
    ...over,
  });

  it('groups children into columns under their root category, preserving order', () => {
    const model = buildShellModel(input({ headerItems: [shop()], categories }));
    const dropdown = model.headerLinks[0].dropdown;

    expect(dropdown?.columns.map((c) => c.title)).toEqual(['Himalayan Style', 'Sacred Materials']);
    expect(dropdown?.columns[0].links.map((l) => l.text)).toEqual(['Malas', 'Mala Bracelets']);
    expect(dropdown?.columns[0].links.map((l) => l.href)).toEqual([
      '/categories/malas',
      '/categories/mala-bracelets',
    ]);
    expect(dropdown?.columns[1].links.map((l) => l.text)).toEqual(['Clear Quartz']);
  });

  it('adds the editorial card only when the item’s own category has a hero image', () => {
    const withImage = buildShellModel(input({ headerItems: [shop()], categories }));
    expect(withImage.headerLinks[0].dropdown?.feature).toEqual({
      href: '/categories/shop',
      title: 'Shop',
      description: 'Everything in the shop.',
      image: { src: '/images/media/shop-hero.jpg', alt: 'Shop' },
    });

    const noImage = categories.map((c) => (c.id === 6 ? { ...c, image_key: null } : c));
    const without = buildShellModel(input({ headerItems: [shop()], categories: noImage }));
    expect(without.headerLinks[0].dropdown?.feature).toBeNull();
  });

  it('leaves links without children as plain links', () => {
    const model = buildShellModel(
      input({ headerItems: [menuItem('About', '/pages/about')], categories }),
    );
    expect(model.headerLinks[0].dropdown).toBeUndefined();
    expect(model.footerLinks.every((l) => l.dropdown === undefined)).toBe(true);
  });

  it('renders the panel as CSS-only hover/focus with a nested mobile list', async () => {
    const model = buildShellModel(input({ headerItems: [shop()], categories }));
    const container = await AstroContainer.create();
    const html = await container.renderToString(StoreNav as never, {
      props: { links: model.headerLinks },
    });

    expect(html).not.toContain('<script');
    expect(html).toContain('group-hover:visible');
    expect(html).toContain('group-focus-within:visible');
    expect(html).toContain('Himalayan Style');
    expect(html).toContain('Sacred Materials');
    // Child links are in the desktop panel and again in the mobile disclosure.
    expect(html.match(/href="\/categories\/mala-bracelets"/g)?.length).toBe(2);
    expect(html).toContain('/images/media/shop-hero.jpg');
    expect(html).toContain('data-nav-disclosure');

    // The column heading is a plain <p>, not a link to the root.
    expect(html).toMatch(/<p[^>]*>Himalayan Style<\/p>/);
    expect(html).not.toContain('href="/categories/himalayan-style"');
  });
});
