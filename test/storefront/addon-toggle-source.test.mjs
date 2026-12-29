import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as qty/button-source): the
// blessing add-on cards toggle in place — selected state + badge only,
// never the cart drawer — while a normal Add to Cart still opens it.
// The two paths live in different files, so pin both sides.
describe('blessing add-on toggle cards', () => {
  const read = (p) => readFileSync(p, 'utf8');
  const detail = () => read('src/design/ProductDetail.astro');

  it('never opens the cart drawer from the add-on bar', () => {
    const src = detail();
    expect(src).not.toContain('data-cart-open');
    // The toggle script takes the submit over from the shell interceptor
    // (which is what opens the drawer for ordinary adds).
    expect(src).toContain("form.addEventListener('submit'");
    expect(src).toContain('event.stopPropagation()');
  });

  it('toggles add/remove from the whole card with a pressed state', () => {
    const src = detail();
    expect(src).toContain('aria-pressed="false"');
    expect(src).toContain("button.setAttribute('aria-pressed', String(added))");
    expect(src).toContain("item.addEventListener('click'");
    // Removal posts the remove action; addition keeps the form's add.
    expect(src).toContain("body.set('_action', 'remove')");
    expect(src).toContain('name="_action" value="add"');
    // Pending guard: one in-flight toggle per card.
    expect(src).toContain('button.disabled = true');
    expect(src).toContain("button.setAttribute('aria-busy', 'true')");
    // No links inside the card to navigate away mid-selection.
    expect(src).not.toContain('class="addon-bar__name" href');
    expect(src).not.toContain('class="addon-bar__thumb" href');
  });

  it('updates the header badge (the aria-live count) without the drawer', () => {
    const src = detail();
    expect(src).toContain("document.querySelector('[data-cart-count-label]')");
    expect(src).toContain('paintBadge(');
    // The badge element itself is the live region.
    expect(read('src/features/storefront/controls/StoreCartControl.astro')).toContain(
      'aria-live="polite"',
    );
  });

  it('keeps the drawer opening for ordinary add-to-cart posts', () => {
    const layout = read('src/layouts/Layout.astro');
    // Shell interceptor: refresh the drawer, then open it.
    expect(layout).toContain('await refresh();');
    expect(layout).toMatch(/await refresh\(\);[\s\S]{0,400}open\(\);/);
  });

  it('restricts remove-by-product to add-on services on the server', () => {
    const route = read('src/pages/api/cart.ts');
    expect(route).toContain("action === 'remove' && !String(form.get('key') ?? '')");
    expect(route).toContain('isAddonServiceSlug(product.slug)');
    expect(route).toContain('withoutProductLines(cart.items, cart.notes, product.public_id)');
    // Duplicate adds stay refused server-side.
    expect(route).toContain('cartHasProduct(cart.items, product.public_id)');
  });
});
