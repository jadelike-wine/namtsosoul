import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as empty-source.test.mjs): overlay
// behaviour lives in client scripts that only run against a live DOM, so no
// unit render exercises it. The contract from the dialog/drawer audit:
// every modal locks background scroll and restores it, backdrop clicks
// dismiss where dismissal is safe, non-modal panels dismiss on Escape and
// click-outside and return focus, and no overlay can strand focus or leave
// the page inert.
const read = (path) => readFileSync(path, 'utf8');

describe('dialogs and drawers', () => {
  it('scroll lock is reference-counted and restores prior overflow', () => {
    const lock = read('src/features/http/scrollLock.ts');
    expect(lock).toContain('previousRootOverflow');
    expect(lock).toContain('previousBodyOverflow');
    expect(lock).toContain('depth += 1');
    expect(lock).toContain('depth -= 1');
  });

  it('cart drawer cannot be hidden by a stale close timer after reopening', () => {
    const layout = read('src/layouts/Layout.astro');
    expect(layout).toContain('clearTimeout(hideTimer)');
    expect(layout).toContain('if (!drawerOpen) drawer.classList.add');
    // Re-opening after an in-drawer update keeps the original opener.
    expect(layout).toContain('if (!drawerOpen) {');
    expect(layout).toContain('lockScroll()');
    expect(layout).toContain('unlockScroll()');
    expect(layout).toContain("setAttribute('aria-expanded'");
    expect(layout).toContain('overscroll-contain');
  });

  it('admin dialogs lock scroll; confirm and media picker dismiss on backdrop', () => {
    const confirm = read('src/features/admin/confirm.ts');
    expect(confirm).toContain('lockScroll()');
    expect(confirm).toContain('unlockScroll()');
    expect(confirm).toContain('event.target === dialog');

    const picker = read('src/features/media/MediaPicker.astro');
    expect(picker).toContain('lockScroll()');
    expect(picker).toContain("dialog.addEventListener('close', unlockScroll)");
    expect(picker).toContain('event.target === dialog');

    // Quick-create holds an unsaved form: labelled, scroll-locked, but no
    // backdrop dismissal.
    const remote = read('src/features/admin/RemoteAssociations.astro');
    expect(remote).toContain('aria-labelledby={`${id}-quick-title`}');
    expect(remote).toContain('lockScroll()');
    expect(remote).not.toContain('event.target === dialog');
  });

  it('mobile nav dismisses on click-outside and stands other panels down', () => {
    const header = read('src/design/Header.astro');
    expect(header).toContain("detail: 'nav'");
    expect(header).toContain("document.addEventListener('pointerdown'");
    // Mega dropdowns are hover/focus CSS; Escape suppresses until leave.
    expect(header).toContain('data-dropdown-suppressed');
    const nav = read('src/features/storefront/controls/StoreNav.astro');
    expect(nav).toContain('.nav-group[data-dropdown-suppressed] .nav-dropdown');
  });

  it('consent banner moves focus only when reopened from settings', () => {
    const analytics = read('src/features/analytics/Analytics.astro');
    expect(analytics).toContain('tabindex="-1"');
    expect(analytics).toContain('panel.focus()');
    expect(analytics).toContain('settings.focus()');
    expect(analytics).toContain('min-h-11');
    expect(analytics).toContain('env(safe-area-inset-bottom)');
  });

  it('admin nav toggle shows focus and dismisses on Escape', () => {
    const admin = read('src/layouts/AdminLayout.astro');
    expect(admin).toContain('peer-focus-visible:outline-2');
    expect(admin).toContain('aria-controls="admin-nav-list"');
    expect(admin).toContain('navToggle.checked = false');
  });

  it('variant photo palette reports expanded state and returns focus', () => {
    const edit = read('src/pages/admin/products/[id]/edit.astro');
    expect(edit).toContain('aria-expanded="false"');
    expect(edit).toContain("trigger.setAttribute('aria-expanded', 'true')");
    expect(edit).toContain("row?.querySelector('[data-photo-trigger]')?.focus()");
    expect(edit).toContain("open.parentElement?.querySelector('[data-photo-trigger]')?.focus()");
  });
});
