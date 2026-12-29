import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as icon/button-source): badge
// rendering and aria naming live in .astro templates no unit render covers.
describe('badges / tags', () => {
  const selector = readFileSync('src/design/ProductSelector.astro', 'utf8');
  const home = readFileSync('src/design/Home.astro', 'utf8');

  it('filters curation markers on every display surface, not in detection', () => {
    const form = readFileSync('src/features/products/form.ts', 'utf8');
    expect(form).toContain('export const NON_MATERIAL_TAGS');
    expect(form).toContain('export function displayMaterialTags');
    const card = readFileSync('src/features/storefront/productCard.ts', 'utf8');
    expect(card).toContain('displayMaterialTags(product.tags)');
    const detail = readFileSync('src/features/storefront/productDetail.ts', 'utf8');
    expect(detail).toContain('displayMaterialTags(product.tags)');
    // Home selection detection still reads the raw list (markers intact),
    // and its reason reuses the same display filter — one shared set.
    const homeTs = readFileSync('src/features/storefront/home.ts', 'utf8');
    expect(homeTs).toContain('materialTagList(product.tags).some');
    expect(homeTs).toContain('displayMaterialTags(product.tags)');
    expect(homeTs).not.toContain('const NON_MATERIAL_TAGS');
  });

  it('lets the selector large link name include alt and badge text', () => {
    // No aria-label on the large link: image alt (authored or product
    // name) plus badge/sold-out text compose the accessible name, same
    // as catalog cards.
    expect(selector).toContain('<a class="ps-large" href={item.href}>');
    expect(selector).not.toContain('aria-label={item.name}');
    // Thumbnail/small buttons keep a name and append badge + sold-out.
    expect(selector).toContain("item.badge ? ` (${item.badge})` : ''");
    expect(selector).toContain("item.inStock ? '' : ` (${soldOutLabel})`");
  });

  it('localizes the chooser group label', () => {
    expect(home).toContain("chooserLabel={zh ? '选择一件新品' : 'Choose a new drop'}");
    expect(home).toContain("chooserLabel={zh ? '选择一件精选' : 'Choose a curated piece'}");
  });

  it('keeps the sold-out badge one ink-pill caliber across surfaces', () => {
    const card = readFileSync('src/design/ProductCard.astro', 'utf8');
    expect(card).toContain('rounded-full bg-ink px-2.5 py-1');
    expect(card).toContain('text-paper');
    // Selector badge padding matches the card (px-2.5 py-1).
    expect(selector).toContain('padding: 0.25rem 0.625rem;');
    expect(selector).toContain('background: var(--color-ink);');
    expect(selector).toContain('color: var(--color-paper);');
  });
});
