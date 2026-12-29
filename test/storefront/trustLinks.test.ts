import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { trustPolicyLinks } from '../../src/features/storefront/trustLinks';

const footer = [
  { href: '/pages/about', text: 'About Us' },
  { href: '/pages/return-warranty', text: 'Return & Warranty' },
  { href: '/pages/shipping-payment', text: 'Shipping & Payment' },
  { href: '/pages/contact', text: 'Contact Us' },
];

describe('trustPolicyLinks', () => {
  it('returns the cart set in wanted order, not menu order', () => {
    expect(trustPolicyLinks(footer, false).map((l) => l.href)).toEqual([
      '/pages/shipping-payment',
      '/pages/return-warranty',
      '/pages/contact',
    ]);
  });

  it('omits pages the merchant has not published into the footer menu', () => {
    const links = trustPolicyLinks(
      footer.filter((i) => i.href !== '/pages/contact'),
      false,
    );
    expect(links.map((l) => l.href)).not.toContain('/pages/contact');
    expect(trustPolicyLinks([], false)).toEqual([]);
  });

  it('localizes labels and dedupes repeated wants', () => {
    const links = trustPolicyLinks(footer, true, [
      '/pages/return-warranty',
      '/pages/return-warranty',
    ]);
    expect(links).toEqual([{ href: '/pages/return-warranty', text: '退换与保修' }]);
  });
});

// Trust audit guardrail: the commitment points (cart page, cart drawer,
// in-store checkout, PayPal checkout) all derive their policy links from the
// visible footer menu via trustPolicyLinks — no hardcoded policy hrefs that
// could go dead when a page is unpublished.
describe('trust links at commitment points', () => {
  it.each([
    'src/pages/cart.astro',
    'src/pages/partials/cart.astro',
    'src/pages/checkout.astro',
    'src/pages/checkout/paypal.astro',
  ])('%s uses trustPolicyLinks', (path) => {
    expect(readFileSync(path, 'utf8')).toContain('trustPolicyLinks(');
  });

  it('paypal checkout no longer hardcodes policy hrefs', () => {
    const paypal = readFileSync('src/pages/checkout/paypal.astro', 'utf8');
    expect(paypal).not.toContain("[tr('Shipping Policy'");
    expect(paypal).not.toContain("[tr('Refund Policy'");
  });
});
