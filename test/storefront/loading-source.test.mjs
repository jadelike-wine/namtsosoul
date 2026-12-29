import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as motion-source.test.mjs): the
// pending floor lives in shared CSS and the guard reads browser submit
// state, so no unit render exercises them. These catch deletion of the
// one marker (aria-busy) every async path shares, and of the guard that
// gives native forms a pending state + double-submit protection.
describe('loading / pending states', () => {
  const base = readFileSync('src/styles/base.css', 'utf8');

  it('dims aria-busy buttons from the shared floor', () => {
    expect(base).toContain("button[aria-busy='true']");
    expect(base).toContain("input[type='submit'][aria-busy='true']");
    const floor = base.slice(base.indexOf('Pending floor'));
    expect(floor).toContain('opacity: 0.55');
    expect(floor).toContain('cursor: progress');
  });

  it('both layouts install the native-form pending guard', () => {
    for (const layout of ['src/layouts/Layout.astro', 'src/layouts/AdminLayout.astro']) {
      const source = readFileSync(layout, 'utf8');
      expect(source).toContain("from '../features/http/pendingSubmit'");
      expect(source).toContain('installPendingSubmitGuard()');
    }
  });

  it('guard stands down for fetch-intercepted forms and restores on bfcache', () => {
    const guard = readFileSync('src/features/http/pendingSubmit.ts', 'utf8');
    // Intercepted forms (cart drawer, settings inline save, confirm
    // dialog) preventDefault during dispatch; the guard must not leave
    // them flagged or dimmed.
    expect(guard).toContain('event.defaultPrevented');
    expect(guard).toContain('delete form.dataset.pendingSubmit');
    // Disabling is deferred so the submitter name/value still posts.
    expect(guard).toContain('setTimeout(');
    expect(guard).toContain("setAttribute('aria-busy', 'true')");
    // bfcache restore undoes exactly what the guard applied.
    expect(guard).toContain('event.persisted');
    expect(guard).toContain('data-pending-applied');
    // Non-navigation forms can opt out.
    expect(guard).toContain('data-no-pending');
  });

  it('fetch-driven storefront buttons pair disabled with aria-busy', () => {
    const layout = readFileSync('src/layouts/Layout.astro', 'utf8');
    expect(layout).toContain("submitter.setAttribute('aria-busy', 'true')");
    expect(layout).toContain("submitter.removeAttribute('aria-busy')");
    const detail = readFileSync('src/design/ProductDetail.astro', 'utf8');
    expect(detail).toContain("button.setAttribute('aria-busy', 'true')");
    expect(detail).toContain("button.removeAttribute('aria-busy')");
  });

  it('image frames paint a placeholder tone while bitmaps load', () => {
    const home = readFileSync('src/design/Home.astro', 'utf8');
    // Full-bleed and carousel heroes sat on bare paper; split already
    // painted its frame. All three now share the surface tone.
    expect(home.match(/\.hero-media \{[^}]*background: var\(--color-surface\)/g)).toHaveLength(3);
    expect(base).toContain('.markdown-content img {');
    const markdownImg = base.slice(base.indexOf('.markdown-content img {'));
    expect(markdownImg).toContain('background: var(--color-surface');
  });
});
