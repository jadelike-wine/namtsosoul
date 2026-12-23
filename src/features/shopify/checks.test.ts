import { describe, it, expect } from 'vitest';
import {
  isIsoCountry,
  isValidShopifyCurrency,
  runReadinessCheck,
  scoreReadiness,
} from './checks';
import type { Finding, ReadinessInput, ReadinessReport, Severity } from './checks';
import type { CustomerRow, OrderSnapshot, ProductSnapshot, UrlAliasRow } from './db';
import type { ProductVariant } from '../products/variants';
import type { ProductImageRow } from '../products/db';

// ── Fixtures ────────────────────────────────────────────────────────────────
// Small factories over the real snapshot types: a case only states the field
// it cares about, so the finding under test cannot be drowned out by unrelated
// noise from a hand-written full row.

const NOW = '2026-01-02T03:04:05.000Z';

function makeImage(over: Partial<ProductImageRow> = {}): ProductImageRow {
  return {
    id: 1,
    product_id: 1,
    image_key: 'blue-shirt.png',
    position: 0,
    alt: 'Blue shirt',
    public_id: null,
    ...over,
  };
}

function makeVariant(over: Partial<ProductVariant> = {}): ProductVariant {
  return {
    id: 1,
    public_id: null,
    product_id: 1,
    label: 'Default',
    price_cents: 1900,
    stock: 5,
    sku: 'SKU-1',
    position: 0,
    active: 1,
    image_id: null,
    weight_grams: null,
    compare_at_cents: null,
    cost_cents: null,
    barcode: null,
    ...over,
  };
}

function makeProduct(over: Partial<ProductSnapshot> = {}): ProductSnapshot {
  return {
    id: 1,
    public_id: null,
    name: 'Blue Shirt',
    slug: 'blue-shirt',
    description: 'A shirt',
    short_description: null,
    specs_json: null,
    design_story: null,
    price_cents: 1900,
    currency: 'USD',
    image_key: 'blue-shirt.png',
    stock: 5,
    active: 1,
    // A product WITH variants carries the group name ("Size"); `null` here would
    // mean the row itself is inconsistent, which is its own (tested) finding.
    variant_label: 'Size',
    weight_grams: 250,
    requires_shipping: 1,
    file_key: null,
    file_name: null,
    file_mime: null,
    file_size_bytes: null,
    related_ids: null,
    created_at: '2025-01-01T00:00:00Z',
    vendor: null,
    product_type: null,
    tags: null,
    barcode: null,
    compare_at_cents: null,
    cost_cents: null,
    seo_title: null,
    seo_description: null,
    variants: [makeVariant()],
    extras: [],
    images: [makeImage()],
    categories: [],
    ...over,
  };
}

function makeCustomer(over: Partial<CustomerRow> = {}): CustomerRow {
  return {
    id: 1,
    public_id: null,
    email: 'ada@example.com',
    first_name: 'Ada',
    last_name: 'Lovelace',
    phone: null,
    country_code: 'US',
    province_code: null,
    city: null,
    address1: null,
    address2: null,
    zip: null,
    company: null,
    tags: null,
    note: null,
    accepts_email_marketing: null,
    email_marketing_opted_at: null,
    accepts_sms_marketing: null,
    sms_marketing_opted_at: null,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
    ...over,
  };
}

function makeOrder(over: Partial<OrderSnapshot> = {}): OrderSnapshot {
  return {
    id: 1,
    public_id: 'ord_1',
    email: 'ada@example.com',
    amount_total_cents: 2400, // 1900 item + 500 shipping
    shipping_cents: 500,
    shipping_label: 'Standard',
    shipping_weight_grams: 250,
    delivery_method: 'ship',
    discount_cents: 0,
    tax_cents: 0,
    currency: 'USD',
    status: 'paid',
    payment_method: 'stripe',
    provider_payment_id: 'pi_1',
    refunded_cents: 0,
    fulfillment_status: 'fulfilled',
    tracking_carrier: null,
    tracking_number: null,
    fulfilled_at: null,
    ship_address: JSON.stringify({ country: 'US', city: 'Springfield' }),
    created_at: '2025-02-01T00:00:00Z',
    note: null,
    items: [
      {
        name: 'Blue Shirt',
        price_cents: 1900,
        quantity: 1,
        sku: 'SKU-1',
        variant_id: 1,
        product_id: 1,
        note: null,
      },
    ],
    refunds: [],
    ...over,
  };
}

function makeAlias(over: Partial<UrlAliasRow> = {}): UrlAliasRow {
  return {
    id: 1,
    resource_kind: 'product',
    resource_id: 1,
    old_url: '/old-blue-shirt',
    new_url: '/blue-shirt',
    created_at: '2025-01-01T00:00:00Z',
    ...over,
  };
}

/** A store with nothing to complain about; a case overrides only its defect. */
function makeInput(over: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    products: [makeProduct()],
    customers: [makeCustomer()],
    orders: [makeOrder()],
    aliases: [makeAlias()],
    categoryCount: 2,
    metafields: [],
    now: NOW,
    ...over,
  };
}

const codesOf = (input: ReadinessInput) => runReadinessCheck(input).findings.map((f) => f.code);

const findingOf = (input: ReadinessInput, code: string) =>
  runReadinessCheck(input).findings.find((f) => f.code === code);

/** Two products that differ only in identity, for cross-record checks. */
function secondProduct(over: Partial<ProductSnapshot> = {}): ProductSnapshot {
  return makeProduct({
    id: 2,
    name: 'Red Shirt',
    slug: 'red-shirt',
    variants: [makeVariant({ id: 2, product_id: 2, sku: 'SKU-2' })],
    images: [makeImage({ id: 2, product_id: 2, image_key: 'red-shirt.png' })],
    ...over,
  });
}

// ── Clean store ─────────────────────────────────────────────────────────────

describe('runReadinessCheck — clean store', () => {
  const report = runReadinessCheck(makeInput());

  it('reports zero findings, a perfect score, and grade excellent', () => {
    expect(report.findings).toEqual([]);
    expect(report.score).toBe(100);
    expect(report.grade).toBe('excellent');
    expect(report.checks.every((c) => c.passed)).toBe(true);
  });

  it('switches check names and finding copy with the interface language', () => {
    const zh = runReadinessCheck(makeInput({ locale: 'zh-CN', products: [makeProduct({ images: [] })] }));
    const en = runReadinessCheck(makeInput({ products: [makeProduct({ images: [] })] }));
    expect(zh.checks.find((c) => c.id === 'products.images')?.name).toBe('商品有图片');
    expect(en.checks.find((c) => c.id === 'products.images')?.name).toBe('Products have images');
    expect(zh.findings[0]?.message).toContain('没有图片');
    expect(zh.findings[0]?.message).not.toContain('has no images');
    expect(en.findings[0]?.message).toContain('has no images');
    expect(en.findings[0]?.message).not.toContain('没有图片');
    expect(en.findings[0]?.message).not.toContain('商品有图片');
  });

  it('counts what it was given, including variants and image rows', () => {
    const sized = runReadinessCheck(
      makeInput({
        products: [
          makeProduct({
            variants: [makeVariant({ id: 1 }), makeVariant({ id: 2, sku: 'SKU-2' })],
            images: [makeImage({ id: 1 }), makeImage({ id: 2, position: 1 })],
          }),
          secondProduct(),
        ],
        customers: [makeCustomer(), makeCustomer({ id: 2, email: 'grace@example.com' })],
        aliases: [makeAlias(), makeAlias({ id: 2, old_url: '/old-red', new_url: '/red-shirt' })],
        categoryCount: 3,
      }),
    );
    expect(sized.counts).toEqual({
      products: 2,
      variants: 3,
      customers: 2,
      orders: 1,
      productImages: 3, // one product carries two image rows, the other one
      categories: 3,
      redirects: 2,
    });
  });

  it('stamps generatedAt from the injected clock, not the wall clock', () => {
    expect(report.generatedAt).toBe(NOW);
    expect(runReadinessCheck(makeInput({ now: undefined })).generatedAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
  });
});

// ── Product errors ──────────────────────────────────────────────────────────

describe('runReadinessCheck — product errors', () => {
  it('flags a missing or non-URL-safe handle', () => {
    const bad = findingOf(
      makeInput({ products: [makeProduct({ name: 'Blue Shirt', slug: 'Blue Shirt' })] }),
      'product.bad-handle',
    );
    const empty = findingOf(
      makeInput({ products: [makeProduct({ slug: '' })] }),
      'product.bad-handle',
    );
    expect(bad).toMatchObject({ severity: 'error' });
    expect(empty).toMatchObject({ severity: 'error' });
  });

  it('flags two products sharing a handle — Shopify keys the import by it', () => {
    const codes = codesOf(
      makeInput({
        products: [makeProduct(), secondProduct({ slug: 'blue-shirt' })],
      }),
    );
    expect(codes).toContain('product.duplicate-handle');
  });

  it('flags an empty (or whitespace-only) title', () => {
    const found = findingOf(
      makeInput({ products: [makeProduct({ name: '   ' })] }),
      'product.missing-title',
    );
    expect(found).toMatchObject({ severity: 'error' });
  });

  it('flags negative and non-finite prices', () => {
    const codes = codesOf(
      makeInput({
        products: [
          makeProduct({ id: 1, slug: 'a', name: 'A', price_cents: -1 }),
          secondProduct({ price_cents: Number.NaN }),
        ],
      }),
    );
    expect(codes.filter((c) => c === 'product.invalid-price')).toHaveLength(2);
  });

  it('flags more than 250 tags on one product', () => {
    const tags = Array.from({ length: 251 }, (_, i) => `tag-${i}`).join(',');
    const found = findingOf(
      makeInput({ products: [makeProduct({ tags })] }),
      'product.too-many-tags',
    );
    expect(found).toMatchObject({ severity: 'error' });
    // Exactly at the limit is legal — the boundary must not fire.
    const atLimit = Array.from({ length: 250 }, (_, i) => `tag-${i}`).join(',');
    expect(codesOf(makeInput({ products: [makeProduct({ tags: atLimit })] }))).not.toContain(
      'product.too-many-tags',
    );
  });

  it('flags more than 2000 variants on one product', () => {
    const variants = Array.from({ length: 2001 }, (_, i) =>
      makeVariant({ id: i + 1, label: `V${i}`, sku: `SKU-${i}`, stock: 0 }),
    );
    const found = findingOf(
      makeInput({ products: [makeProduct({ variants })] }),
      'product.too-many-variants',
    );
    expect(found).toMatchObject({ severity: 'error' });
  });

  it('flags a SKU reused across variants (inventory matches by SKU)', () => {
    const codes = codesOf(
      makeInput({
        products: [
          makeProduct({ variants: [makeVariant({ id: 1, sku: 'SHARED' })] }),
          secondProduct({ variants: [makeVariant({ id: 2, product_id: 2, sku: 'SHARED' })] }),
        ],
      }),
    );
    expect(codes).toContain('product.duplicate-sku');
  });

  it('flags variants with no option-group label, which would import as "Option"', () => {
    const codes = codesOf(makeInput({ products: [makeProduct({ variant_label: null })] }));
    expect(codes).toContain('product.missing-variant-label');
    // A product with no variants has no option to name — nothing to flag.
    const noVariants = codesOf(
      makeInput({ products: [makeProduct({ variants: [], variant_label: null })] }),
    );
    expect(noVariants).not.toContain('product.missing-variant-label');
  });
});

// ── Warnings must not block ─────────────────────────────────────────────────

describe('runReadinessCheck — warnings degrade but do not block', () => {
  it('treats a stocked variant with no SKU as a warning, not an error', () => {
    const report = runReadinessCheck(
      makeInput({ products: [makeProduct({ variants: [makeVariant({ sku: null, stock: 4 })] })] }),
    );
    expect(report.findings).toEqual([
      expect.objectContaining({ code: 'product.variant-missing-sku', severity: 'warning' }),
    ]);
    expect(report.grade).not.toBe('blocked');
    expect(report.score).toBeLessThan(100);
  });

  it('treats a product with no images as a warning — it can still import', () => {
    const report = runReadinessCheck(makeInput({ products: [makeProduct({ images: [] })] }));
    expect(report.findings).toEqual([
      expect.objectContaining({ code: 'product.no-images', severity: 'warning' }),
    ]);
    expect(report.grade).not.toBe('blocked');
    expect(report.score).toBeLessThan(100);
  });

  it('treats an unknown order currency as a warning', () => {
    const report = runReadinessCheck(makeInput({ orders: [makeOrder({ currency: 'NOTACUR' })] }));
    expect(report.findings).toEqual([
      expect.objectContaining({ code: 'order.unsupported-currency', severity: 'warning' }),
    ]);
    expect(report.grade).not.toBe('blocked');
  });

  it('rejects a well-formed but non-existent currency code', () => {
    // `Intl.NumberFormat` accepts any three letters, so well-formedness alone
    // would let 'ZZZ' through and this warning would never fire.
    const report = runReadinessCheck(makeInput({ orders: [makeOrder({ currency: 'ZZZ' })] }));
    expect(report.findings.map((f) => f.code)).toContain('order.unsupported-currency');
  });

  it('reads the country out of the stored JSON address', () => {
    // ship_address is a JSON string; treating it as an object made this check
    // dead code, so an invalid country could never be reported.
    const report = runReadinessCheck(
      makeInput({ orders: [makeOrder({ ship_address: JSON.stringify({ country: 'XX' }) })] }),
    );
    expect(report.findings).toEqual([
      expect.objectContaining({ code: 'order.invalid-country', severity: 'warning' }),
    ]);
  });

  it('accepts destinations the old hand-kept list rejected', () => {
    // CI (Côte d'Ivoire), CW (Curaçao) and SX (Sint Maarten) were missing from
    // this module's private country set — a real order there looked invalid.
    for (const country of ['CI', 'CW', 'SX', 'BQ', 'NF']) {
      const report = runReadinessCheck(
        makeInput({ orders: [makeOrder({ ship_address: JSON.stringify({ country }) })] }),
      );
      expect(report.findings.map((f) => f.code)).not.toContain('order.invalid-country');
    }
  });

  it('does not throw on a malformed stored address', () => {
    const report = runReadinessCheck(
      makeInput({ orders: [makeOrder({ ship_address: '{oops' })] }),
    );
    expect(report.findings.map((f) => f.code)).not.toContain('order.invalid-country');
  });

});

// ── Customer errors ─────────────────────────────────────────────────────────

describe('runReadinessCheck — customer errors', () => {
  it('flags an address that is not an email', () => {
    const found = findingOf(
      makeInput({ customers: [makeCustomer({ id: 4, email: 'not-an-email' })] }),
      'customer.invalid-email',
    );
    expect(found).toMatchObject({ severity: 'error' });
  });

  it('flags the same email twice, ignoring case — Shopify dedupes on it', () => {
    const codes = codesOf(
      makeInput({
        customers: [
          makeCustomer({ id: 1, email: 'Ada@Example.com' }),
          makeCustomer({ id: 2, email: 'ada@example.com' }),
        ],
      }),
    );
    expect(codes).toContain('customer.duplicate-email');
  });
});

// ── Order errors ────────────────────────────────────────────────────────────

describe('runReadinessCheck — order errors', () => {
  it('flags a total that does not reconcile with items + shipping − discount + tax', () => {
    const found = findingOf(
      makeInput({ orders: [makeOrder({ amount_total_cents: 999 })] }),
      'order.amount-mismatch',
    );
    expect(found).toMatchObject({ severity: 'error' });
  });

  it('accepts a one-cent rounding drift, so normal tax rounding is not an error', () => {
    const codes = codesOf(makeInput({ orders: [makeOrder({ amount_total_cents: 2401 })] }));
    expect(codes).not.toContain('order.amount-mismatch');
  });

  it('flags a refund larger than the order total', () => {
    const found = findingOf(
      makeInput({ orders: [makeOrder({ refunded_cents: 5000 })] }),
      'order.over-refunded',
    );
    expect(found).toMatchObject({ severity: 'error' });
  });
});

// ── Redirect errors ─────────────────────────────────────────────────────────

describe('runReadinessCheck — redirect errors', () => {
  it('flags a redirect that points at itself (loop)', () => {
    const found = findingOf(
      makeInput({ aliases: [makeAlias({ old_url: '/loop', new_url: '/loop' })] }),
      'redirect.loop',
    );
    expect(found).toMatchObject({ severity: 'error' });
  });

  it('flags a source on a Shopify reserved path, which cannot be redirected', () => {
    const found = findingOf(
      makeInput({ aliases: [makeAlias({ old_url: '/cart', new_url: '/blue-shirt' })] }),
      'redirect.reserved-path',
    );
    expect(found).toMatchObject({ severity: 'error' });
  });

  it('flags a two-hop cycle (A→B plus B→A)', () => {
    const codes = codesOf(
      makeInput({
        aliases: [
          makeAlias({ id: 1, old_url: '/a', new_url: '/b' }),
          makeAlias({ id: 2, old_url: '/b', new_url: '/a' }),
        ],
      }),
    );
    expect(codes).toContain('redirect.loop');
  });
});

// ── Grading ─────────────────────────────────────────────────────────────────

describe('runReadinessCheck — grading', () => {
  it('blocks on a single error even when every other area is clean', () => {
    const report = runReadinessCheck(
      makeInput({ products: [makeProduct(), secondProduct({ price_cents: -1 })] }),
    );
    expect(report.findings).toHaveLength(1);
    expect(report.checks.filter((c) => !c.passed)).toHaveLength(1);
    expect(report.grade).toBe('blocked');
  });

  it('grades a warnings-only store risky, never blocked', () => {
    const report = runReadinessCheck(makeInput({ products: [makeProduct({ images: [] })] }));
    expect(report.grade).toBe('risky');
  });
});

// ── scoreReadiness as a pure function ───────────────────────────────────────

function checkList(total: number, passedCount = total): ReadinessReport['checks'] {
  return Array.from({ length: total }, (_, i) => ({
    id: `check-${i}`,
    name: `Check ${i}`,
    passed: i < passedCount,
    detail: '',
  }));
}

function finding(severity: Severity): Finding {
  return { code: `test.${severity}`, severity, message: 'test finding' };
}

describe('scoreReadiness', () => {
  it('scores a perfect store 100 / excellent', () => {
    expect(scoreReadiness(checkList(13), [])).toEqual({ score: 100, grade: 'excellent' });
  });

  it('takes a warning penalty off an otherwise perfect check mix', () => {
    const { score, grade } = scoreReadiness(checkList(13), [finding('warning')]);
    expect(score).toBeLessThan(100);
    expect(grade).toBe('risky');
  });

  it('never scores an error above a warning with the same check mix', () => {
    const mix = checkList(13, 12);
    const warn = scoreReadiness(mix, [finding('warning')]).score;
    const err = scoreReadiness(mix, [finding('error')]).score;
    expect(err).toBeLessThanOrEqual(warn);
    expect(scoreReadiness(mix, [finding('error')]).grade).toBe('blocked');
  });

  it('floors at 0 rather than going negative under many errors', () => {
    const manyErrors = Array.from({ length: 40 }, () => finding('error'));
    const { score, grade } = scoreReadiness(checkList(10, 1), manyErrors);
    expect(score).toBe(0);
    expect(grade).toBe('blocked');
  });

  it('grades info-only findings good', () => {
    expect(scoreReadiness(checkList(13), [finding('info')]).grade).toBe('good');
  });
});

// ── Validators ──────────────────────────────────────────────────────────────

describe('isValidShopifyCurrency', () => {
  it('accepts ISO codes in any case', () => {
    expect(isValidShopifyCurrency('usd')).toBe(true);
    expect(isValidShopifyCurrency('USD')).toBe(true);
    expect(isValidShopifyCurrency('JPY')).toBe(true);
  });

  it('rejects a malformed or empty code', () => {
    expect(isValidShopifyCurrency('NOTACUR')).toBe(false);
    expect(isValidShopifyCurrency('')).toBe(false);
    expect(isValidShopifyCurrency(null)).toBe(false);
  });
});

describe('isIsoCountry', () => {
  it('accepts real alpha-2 codes, case-insensitively', () => {
    expect(isIsoCountry('US')).toBe(true);
    expect(isIsoCountry('de')).toBe(true);
  });

  it('rejects unknown, empty, and alpha-3 codes', () => {
    expect(isIsoCountry('XX')).toBe(false);
    expect(isIsoCountry('')).toBe(false);
    expect(isIsoCountry('USA')).toBe(false);
  });
});

it('localizes readiness findings for the dashboard while retaining English by default', () => {
  const input = makeInput({ products: [makeProduct({ name: 'Example', slug: '' })] });
  const en = runReadinessCheck(input);
  const zh = runReadinessCheck({ ...input, locale: 'zh-CN' });
  expect(en.findings.find(f => f.code === 'product.bad-handle')?.message).toContain('valid URL handle');
  expect(zh.findings.find(f => f.code === 'product.bad-handle')?.message).toContain('有效的网址标识');
  expect(zh.checks[0]?.name).toBe('商品网址标识有效且唯一');
});
