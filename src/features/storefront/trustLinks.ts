/**
 * Trust/policy links shown at commitment points (cart, cart drawer,
 * checkout). Derived from the footer's visible menu items — the same source
 * the product page uses — so an unpublished or removed policy page can never
 * leave a dead link next to a checkout button. Labels are canonical per slug
 * (menu text is merchant content stored in English), matching the footer's
 * Chinese label map.
 */
export interface TrustLink {
  href: string;
  text: string;
}

const LABELS: Record<string, { en: string; zh: string }> = {
  '/pages/shipping-payment': { en: 'Shipping & Payment', zh: '配送与支付' },
  '/pages/return-warranty': { en: 'Return & Warranty', zh: '退换与保修' },
  '/pages/contact': { en: 'Contact Us', zh: '联系我们' },
  '/pages/track-order': { en: 'Track Your Package', zh: '追踪包裹' },
  '/pages/privacy-policy': { en: 'Privacy Policy', zh: '隐私政策' },
  '/pages/terms-of-service': { en: 'Terms of Service', zh: '服务条款' },
};

/** Default set for cart/checkout: delivery terms, returns, and a human. */
export const CART_TRUST_HREFS = [
  '/pages/shipping-payment',
  '/pages/return-warranty',
  '/pages/contact',
] as const;

/**
 * Pick the wanted policy pages out of already-visible footer menu items, in
 * the wanted order, deduped. Pages the merchant has not published (or not
 * put in the footer menu) are simply omitted.
 */
export function trustPolicyLinks(
  items: ReadonlyArray<{ href: string; text: string }>,
  zh: boolean,
  wanted: readonly string[] = CART_TRUST_HREFS,
): TrustLink[] {
  const present = new Set(items.map((item) => item.href));
  return wanted
    .filter((href, index) => present.has(href) && wanted.indexOf(href) === index)
    .map((href) => ({
      href,
      text: LABELS[href] ? (zh ? LABELS[href].zh : LABELS[href].en) : href,
    }));
}
