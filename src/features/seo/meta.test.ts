import { describe, expect, it } from 'vitest';
import {
  breadcrumbJsonLd,
  categoryMetaDescription,
  homeMetaDescription,
  organizationJsonLd,
  productOgPrice,
  serializeJsonLd,
  shareUrl,
  truncateMetaDescription,
} from './meta';

describe('serializeJsonLd', () => {
  it('escapes script breakouts while staying valid JSON', () => {
    const hostile = '</script><script>alert(1)</script> & "quotes"';
    const serialized = serializeJsonLd({ name: hostile });
    expect(serialized).not.toContain('</script>');
    expect(serialized).not.toContain('<');
    expect(JSON.parse(serialized)).toEqual({ name: hostile });
  });
});

describe('organizationJsonLd', () => {
  it('emits only confirmed fields, with logo when set', () => {
    const parsed = JSON.parse(
      organizationJsonLd({
        name: 'kailashorigin',
        url: 'https://kailashorigin.com/',
        logoUrl: 'https://kailashorigin.com/images/logo.png',
      }),
    );
    expect(parsed).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'kailashorigin',
      url: 'https://kailashorigin.com/',
      logo: 'https://kailashorigin.com/images/logo.png',
    });
  });

  it('omits logo instead of inventing one', () => {
    const parsed = JSON.parse(
      organizationJsonLd({ name: 'Shop', url: 'https://shop.example/', logoUrl: null }),
    );
    expect(parsed).not.toHaveProperty('logo');
    expect(parsed).not.toHaveProperty('address');
    expect(parsed).not.toHaveProperty('telephone');
  });
});

describe('breadcrumbJsonLd', () => {
  it('numbers levels from the root in page hierarchy order', () => {
    const parsed = JSON.parse(
      breadcrumbJsonLd([
        { name: 'Home', url: 'https://shop.example/' },
        { name: 'All products', url: 'https://shop.example/products' },
        { name: 'Beanie', url: 'https://shop.example/products/beanie' },
      ]),
    );
    expect(parsed['@type']).toBe('BreadcrumbList');
    expect(parsed.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://shop.example/' },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'All products',
        item: 'https://shop.example/products',
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: 'Beanie',
        item: 'https://shop.example/products/beanie',
      },
    ]);
  });
});

describe('productOgPrice', () => {
  it('converts minor units at the currency precision', () => {
    expect(productOgPrice(3800, 'usd')).toEqual({ amount: '38.00', currency: 'USD' });
    expect(productOgPrice(1999, 'eur')).toEqual({ amount: '19.99', currency: 'EUR' });
    // Zero-decimal currency: minor units are already major units.
    expect(productOgPrice(1000, 'jpy')).toEqual({ amount: '1000', currency: 'JPY' });
  });
});

describe('homeMetaDescription', () => {
  it('uses the existing brand copy in both locales, not a placeholder', () => {
    expect(homeMetaDescription('en')).toContain('Quiet design, honest materials');
    expect(homeMetaDescription('zh-CN')).toContain('安静的设计，诚实的材料');
    expect(homeMetaDescription('en')).not.toMatch(/^Shop /);
    // Layout truncates meta descriptions at 160 chars; stay inside it.
    expect(homeMetaDescription('en').length).toBeLessThanOrEqual(160);
  });
});


describe('categoryMetaDescription', () => {
  it('slots the category name into the catalog brand wording, both locales', () => {
    expect(categoryMetaDescription('Bracelets', 'en')).toBe(
      'Shop Bracelets — quiet design, honest materials, and pieces that stay with you.',
    );
    expect(categoryMetaDescription('手链', 'zh-CN')).toContain('浏览手链');
  });
});

describe('truncateMetaDescription', () => {
  it('leaves short text untouched and collapses whitespace', () => {
    expect(truncateMetaDescription('  Quiet   design. ')).toBe('Quiet design.');
  });
  it('cuts English on a word boundary, not mid-word', () => {
    const out = truncateMetaDescription('word '.repeat(60).trim());
    expect(out.length).toBeLessThanOrEqual(160);
    expect(out.endsWith('word…')).toBe(true);
  });
  it('cuts Chinese at sentence punctuation when there are no spaces', () => {
    const out = truncateMetaDescription('安静的设计，诚实的材料，值得长久陪伴的物件。'.repeat(12));
    expect(out.length).toBeLessThanOrEqual(160);
    expect(out).toMatch(/[。，]…$/);
  });
});

describe('shareUrl', () => {
  it('strips the sharer utm/click ids, keeps functional params, adds share marker', () => {
    const out = new URL(shareUrl('https://shop.example/products/x?utm_campaign=spring&gclid=abc&size=17'));
    expect(out.searchParams.get('utm_campaign')).toBeNull();
    expect(out.searchParams.get('gclid')).toBeNull();
    expect(out.searchParams.get('size')).toBe('17');
    expect(out.searchParams.get('utm_source')).toBe('share');
    expect(out.searchParams.get('utm_medium')).toBe('social');
  });
});
