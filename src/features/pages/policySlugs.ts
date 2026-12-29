/**
 * Policy-page slugs the storefront hard-codes: footer HELP grouping and
 * Chinese labels (Footer.astro), header quick links (Header.astro), and
 * cart/checkout trust links (storefront/trustLinks.ts) all key off these
 * exact slugs. Renaming or unpublishing one silently removes those links,
 * so the admin warns before the merchant does it. Not a hard block — a shop
 * may genuinely not offer e.g. order tracking.
 */
export const POLICY_SLUGS = [
  'return-warranty',
  'shipping-payment',
  'terms-of-service',
  'privacy-policy',
  'about',
  'contact',
  'track-order',
] as const;

export function isPolicySlug(slug: string): boolean {
  return (POLICY_SLUGS as readonly string[]).includes(slug);
}

/** Bilingual admin warning shown when editing/deleting a policy page. */
export function policySlugWarning(slug: string, zh: boolean): string {
  return zh
    ? `这是政策页（${slug}）：页脚分组、顶部快捷链接与购物车/结账信任链接都按这个网址标识匹配。改名或取消发布后，这些链接会静默消失，请确认这是有意为之。`
    : `This is a policy page (${slug}): the footer grouping, header quick links, and cart/checkout trust links all match on this exact slug. Renaming or unpublishing it makes those links disappear silently — only do so on purpose.`;
}
