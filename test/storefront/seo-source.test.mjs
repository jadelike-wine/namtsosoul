import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions, same reason as shell-source.test.mjs: Layout
// and the routes read request context/bindings and cannot render through
// AstroContainer. The pure shapes are locked in src/features/seo/meta.test.ts
// and src/pages/sitemap.xml.test.ts; these catch the wiring regressing —
// e.g. /products canonicaling to the homepage again.
describe('SEO metadata wiring', () => {
  const layout = readFileSync('src/layouts/Layout.astro', 'utf8');
  const productsIndex = readFileSync('src/pages/products/index.astro', 'utf8');
  const productPage = readFileSync('src/pages/products/[slug].astro', 'utf8');
  const homePage = readFileSync('src/pages/index.astro', 'utf8');

  it('defaults canonical to the page itself in Layout', () => {
    expect(layout).toContain(
      'canonicalOverride ?? new URL(Astro.url.pathname, origin).href',
    );
  });

  it('/products does not override canonical to the homepage', () => {
    expect(productsIndex).not.toContain('canonical=');
    expect(productsIndex).not.toContain("new URL('/',");
  });

  it('renders og:type from the route and og:price when provided', () => {
    expect(layout).toContain('<meta property="og:type" content={ogType} />');
    expect(layout).toContain('og:price:amount');
    expect(layout).toContain('og:price:currency');
  });

  it('social images carry authored alt, falling back to the page title', () => {
    expect(layout).toContain(
      '<meta property="og:image:alt" content={imageAlt?.trim() || pageTitle} />',
    );
    expect(layout).toContain(
      '<meta name="twitter:image:alt" content={imageAlt?.trim() || pageTitle} />',
    );
    expect(productPage).toContain('imageAlt={seo.imageAlt}');
  });

  it('catalog page shares with the first product image, not an imageless card', () => {
    expect(productsIndex).toContain('image={model.products[0]?.image.src}');
    expect(productsIndex).toContain('imageAlt={model.products[0]?.image.alt}');
  });

  it('meta description truncates on a word boundary via the pure helper', () => {
    expect(layout).toContain('truncateMetaDescription(');
    expect(layout).not.toContain('.slice(0, 160)');
  });

  it('product pages declare og:type=product with price and breadcrumb', () => {
    expect(productPage).toContain('ogType="product"');
    expect(productPage).toContain('ogPrice={seo.ogPrice}');
    expect(productPage).toContain("path: '/products'");
  });

  it('homepage passes brand description, og image, and Organization JSON-LD', () => {
    expect(homePage).toContain('description={homeMetaDescription(locale)}');
    expect(homePage).toContain('image={ogImage}');
    expect(homePage).toContain('organization');
    expect(layout).toContain('organizationJsonLd');
    expect(layout).toContain('breadcrumbJsonLd');
  });
});
