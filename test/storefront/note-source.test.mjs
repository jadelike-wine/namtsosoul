import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as price-source): the blessing
// name/wording guidance is spread across the add-on bar, cart, drawer and
// three checkout paths, so no single render exercises every surface. These
// lock the note audit's caliber: the FAQ tells buyers to put the name and
// blessing wording in the order note, so every surface on the way to
// checkout must say so, and the 500-character limit must be disclosed
// wherever the order note can be typed.
describe('order note guidance', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('guides blessing buyers to the order note from the add-on bar and cart', () => {
    expect(read('src/design/ProductDetail.astro')).toContain(
      'Write the name and blessing wording in the order note at checkout.',
    );
    for (const p of ['src/pages/cart.astro', 'src/pages/partials/cart.astro']) {
      const src = read(p);
      expect(src).toContain('isServiceProduct(l.product)');
      expect(src).toContain('order note at checkout');
    }
  });

  it('names the blessing use and discloses the limit on every checkout path', () => {
    for (const p of [
      'src/pages/checkout.astro',
      'src/pages/checkout/paypal.astro',
      'src/pages/express.astro',
    ]) {
      const src = read(p);
      expect(src).toContain('name and blessing wording for a blessing service');
      expect(src).toContain('Up to 500 characters.');
      expect(src).toContain('最多 500 字。');
    }
    // The PayPal order note is not hidden behind a closed disclosure.
    expect(read('src/pages/checkout/paypal.astro')).toContain(
      '<details class="mt-3 text-sm" open>',
    );
  });

  it('labels the service item note as the name/blessing field', () => {
    const form = read('src/features/storefront/controls/ProductPurchaseForm.astro');
    expect(form).toContain('Add the name and blessing wording (optional)');
    expect(form).toContain('one place is enough');
    expect(read('src/features/storefront/productDetail.ts')).toContain(
      'serviceProduct: isServiceProduct(product),',
    );
  });

  it('echoes the order note in both order emails via the outbox', () => {
    const outbox = read('src/features/email/outbox.ts');
    expect(outbox).toContain('getCheckoutNote(db, order.public_id)');
    expect(outbox).toContain('orderNote,');
  });
});

describe('item note counter', () => {
  it('shows a live visual counter wired to the textarea limit', () => {
    const form = readFileSync('src/features/storefront/controls/ProductPurchaseForm.astro', 'utf8');
    expect(form).toContain('data-note-count');
    expect(form).toContain('aria-describedby="item-note-hint"');
    expect(form).toContain("note.addEventListener('input', syncNoteCount)");
    expect(form).toContain('note.maxLength');
  });
});
