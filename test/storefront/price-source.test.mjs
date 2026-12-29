import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as button/motion-source): price
// presentation wording is spread across design components and pages, so no
// single render exercises every surface. These lock the unified calibers
// from the price audit: From marker, free-shipping wording, discount sign,
// and price-change announcements.
describe('price presentation', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('uses one From marker caliber on card, detail and selector', () => {
    expect(read('src/design/ProductCard.astro')).toContain('<Localized en="From " zh="起价 " />');
    expect(read('src/design/ProductDetail.astro')).toContain('<Localized en="From " zh="起价 " />');
    const home = read('src/features/storefront/home.ts');
    expect(home).toContain('`From ${card.formattedPrice}`');
    expect(home).toContain('`起价 ${card.formattedPrice}`');
    // Compare-at stays pass-through only until the captain decides on
    // strikethrough rendering: no design surface may render it.
    for (const p of ['src/design/ProductCard.astro', 'src/design/ProductDetail.astro', 'src/design/ProductSelector.astro']) {
      expect(read(p)).not.toMatch(/compareAt(Formatted|Cents)?\s*[}]/);
      expect(read(p)).not.toContain('line-through');
    }
  });

  it('announces price changes to assistive tech', () => {
    // Selector manual selection announces name + price, not name alone.
    const selector = read('src/design/ProductSelector.astro');
    expect(selector).toContain("querySelector('.ps-price')");
    expect(selector).toContain('announce(price ? `${name}, ${price}` : name)');
    // Detail variant/extra changes announce via a live region armed only
    // after the initial sync, so page load stays silent.
    const slug = read('src/pages/products/[slug].astro');
    const sync = slug.indexOf('update(false);');
    const arm = slug.indexOf("out.setAttribute('aria-live', 'polite')");
    expect(sync).toBeGreaterThan(-1);
    expect(arm).toBeGreaterThan(sync);
  });

  it('states shipping/taxes are calculated at checkout under cart subtotals', () => {
    for (const p of ['src/pages/cart.astro', 'src/pages/partials/cart.astro']) {
      const s = read(p);
      expect(s).toContain('Shipping and taxes are calculated at checkout where applicable.');
      expect(s).toContain('运费与税费（如适用）将在结账时计算。');
    }
  });

  it('shows free shipping as Free on the PayPal rail, like in-store checkout', () => {
    const paypal = read('src/pages/checkout/paypal.astro');
    expect(paypal).toContain("option.amountCents === 0 ? tr('Free', '免费')");
    expect(paypal).toContain("shipping === 0 ? tr('Free', '免费')");
    expect(read('src/features/payments/paypal/browser.ts')).toContain(
      "Number(amount) === 0 ? tr('Free', '免费')",
    );
  });

  it('uses the minus sign for discount rows, matching admin and email HTML', () => {
    expect(read('src/pages/order/[token].astro')).toContain(
      '&minus;{formatPrice(order.discount_cents, order.currency)}',
    );
  });
});
