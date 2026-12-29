import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as shell-source.test.mjs):
// Layout.astro reads request context, so it cannot render through
// AstroContainer; these catch deletion/renaming of the a11y hooks.
describe('storefront accessibility hooks', () => {
  const layout = readFileSync('src/layouts/Layout.astro', 'utf8');
  const base = readFileSync('src/styles/base.css', 'utf8');

  it('renders a skip link as the first tab stop, targeting <main>', () => {
    expect(layout).toContain('href="#main-content"');
    expect(layout).toContain('Skip to main content');
    expect(layout).toContain('id="main-content"');
    // Skip link must precede the header in DOM order to be the first tab stop.
    expect(layout.indexOf('href="#main-content"')).toBeLessThan(layout.indexOf('<StoreHeader'));
  });

  it('cart drawer manages focus: inert background, trap, return to opener', () => {
    expect(layout).toContain('aria-modal="true"');
    expect(layout).toContain('el.inert = true');
    expect(layout).toContain('el.inert = false');
    expect(layout).toContain("drawer.querySelector('[data-cart-close]')?.focus()");
    expect(layout).toContain('opener.focus()');
    expect(layout).toContain("e.key !== 'Tab'");
  });

  it('keeps a global focus-visible floor under component rings', () => {
    expect(base).toContain(':focus-visible');
    expect(base).toContain('outline: 2px solid var(--color-brand');
  });

  it('cart drawer thumbnail link has an accessible name', () => {
    // The thumbnail image is decorative (alt=""), so the link itself must
    // carry the product name or it is announced as an unnamed link.
    const drawer = readFileSync('src/pages/partials/cart.astro', 'utf8');
    expect(drawer).toContain('aria-label={l.product.name}');
  });

  it('cart line controls name the product they act on', () => {
    for (const file of ['src/pages/cart.astro', 'src/pages/partials/cart.astro']) {
      const source = readFileSync(file, 'utf8');
      expect(source).toContain('Quantity for ${l.product.name}');
      expect(source).toContain('Remove ${l.product.name}');
    }
  });
});

describe('account auth form hooks', () => {
  const login = readFileSync('src/pages/account/login.astro', 'utf8');
  const passwordForm = readFileSync('src/features/auth/CustomerPasswordForm.astro', 'utf8');
  const passwordLogic = readFileSync('src/features/auth/customerPasswordForm.ts', 'utf8');
  const account = readFileSync('src/pages/account/index.astro', 'utf8');

  it('login preserves a same-origin returnTo and announces expired sessions', () => {
    expect(login).toContain('safeReturnPath');
    expect(login).toContain('name="returnTo"');
    expect(login).toContain("notice') === 'expired'");
    expect(account).toContain('notice=expired');
  });

  it('auth errors are tied to their fields and submits are single-flight', () => {
    expect(login).toContain('id="login-error"');
    expect(login).toContain('aria-invalid');
    expect(passwordForm).toContain('id="auth-error"');
    expect(passwordLogic).toContain('errorField');
    expect(login).toContain('data-auth-form');
    expect(passwordForm).toContain('data-auth-form');
    expect(login).toContain('data-password-toggle');
    expect(passwordForm).toContain('data-password-toggle');
    expect(login).toContain('inputmode="email"');
    expect(passwordForm).toContain('inputmode="email"');
  });
});

describe('navigation current-page hooks', () => {
  it('header, footer, and merchant nav mark the current page', () => {
    const header = readFileSync('src/design/Header.astro', 'utf8');
    const footer = readFileSync('src/design/Footer.astro', 'utf8');
    const nav = readFileSync('src/features/storefront/controls/StoreNav.astro', 'utf8');
    expect(header).toContain('aria-current');
    expect(header).toContain('currentPath={currentPath}');
    expect(footer).toContain('aria-current={current(link.href)}');
    // Inline row, dropdown trigger/children, and the mobile disclosure.
    expect(nav.match(/aria-current=\{current\(/g)?.length).toBeGreaterThanOrEqual(5);
  });
});

describe('form error focus and input hints', () => {
  it('layouts focus the first invalid field after a server error reload', () => {
    const layout = readFileSync('src/layouts/Layout.astro', 'utf8');
    const admin = readFileSync('src/layouts/AdminLayout.astro', 'utf8');
    expect(layout).toContain(`querySelector('[aria-invalid="true"]')?.focus()`);
    expect(admin).toContain(`querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()`);
  });

  it('admin login error is announced and tied to the password field', () => {
    const login = readFileSync('src/pages/admin/login.astro', 'utf8');
    expect(login).toContain('id="admin-login-error" role="alert"');
    expect(login).toContain("aria-describedby={error ? 'admin-login-error' : undefined}");
  });

  it('search inputs hint the mobile search key and cap length', () => {
    for (const file of ['src/pages/search.astro', 'src/features/storefront/controls/StoreSearch.astro']) {
      const src = readFileSync(file, 'utf8');
      expect(src).toContain('enterkeyhint="search"');
      expect(src).toContain('maxlength="200"');
    }
  });
});

describe('field focus floor and gallery keys (audit 7)', () => {
  it('fields that reset outline still get a visible focus ring', () => {
    const base = readFileSync('src/styles/base.css', 'utf8');
    // Unlayered floor: focus:outline-none utilities beat @layer base, so
    // the field rule must live outside a layer and skip ring-drawn fields.
    expect(base).toContain("input:not([type='checkbox'])");
    expect(base).toContain(":not([class*='focus-visible:ring']):focus-visible");
    const form = readFileSync(
      'src/features/storefront/controls/ProductPurchaseForm.astro',
      'utf8',
    );
    expect(form).not.toContain('button:focus-visible { outline: none;');
    expect(form).toContain('.style-options button:focus-visible { outline: 2px solid');
  });

  it('gallery carousel track answers arrow/Home/End keys', () => {
    const slug = readFileSync('src/pages/products/[slug].astro', 'utf8');
    expect(slug).toContain("track.addEventListener('keydown'");
    for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
      expect(slug).toContain(`event.key === '${key}'`);
    }
    // Focus inside a slide (zoom/video) must not be hijacked.
    expect(slug).toContain('event.target !== track');
  });
});

describe('admin accessibility hooks', () => {
  it('renders a skip link as the first tab stop, targeting admin <main>', () => {
    const admin = readFileSync('src/layouts/AdminLayout.astro', 'utf8');
    expect(admin).toContain('href="#admin-main-content"');
    expect(admin).toContain('Skip to main content');
    expect(admin).toContain('跳到主要内容');
    expect(admin).toContain('id="admin-main-content"');
    // Skip link must precede the sidebar nav in DOM order.
    expect(admin.indexOf('href="#admin-main-content"')).toBeLessThan(admin.indexOf('id="admin-nav"'));
  });
});
