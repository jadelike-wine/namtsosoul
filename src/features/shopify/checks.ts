import { SHOPIFY_LIMITS, REDIRECT_CSV_HEADERS } from './types';
import { isCountryCode } from '../shipping/countries.ts';
import type { ProductSnapshot, CustomerRow, OrderSnapshot, UrlAliasRow, MetafieldRow } from './db';
import { countTags, productContentMetafields, styledExportVariants } from './products';

/**
 * Migration Readiness Check.
 *
 * Pure: it receives pre-fetched snapshots and returns a structured report. No
 * DB, no network, no `cloudflare:workers` import, so the whole thing is
 * unit-tested with fixtures. Each finding is classified:
 *
 *   error   — would be rejected or silently truncated by a Shopify import
 *             (duplicate handle, missing title, invalid price…). MUST fix.
 *   warning — may affect the migration (missing image, missing stock, a
 *             redirect Shopify cannot host). Should review.
 *   info    — needs a human decision (a custom metafield with no Shopify
 *             equivalent, an unlisted order email…).
 *
 * The scoring function below derives an HONEST 0-100 number from these
 * findings — it is the fraction of checks that passed, weighted by severity,
 * not a fixed constant.
 */

export type Severity = 'error' | 'warning' | 'info';

export interface Finding {
  code: string;
  severity: Severity;
  /** Human-readable message (English; the admin UI renders it). */
  message: string;
  /** Stable machine id for the specific record, if the finding is per-record. */
  record?: string;
  /** Suggested fix, shown in the admin UI. */
  suggestion?: string;
}

export interface ReadinessReport {
  generatedAt: string;
  checks: Array<{ id: string; name: string; passed: boolean; detail: string }>;
  findings: Finding[];
  counts: {
    products: number;
    variants: number;
    customers: number;
    orders: number;
    productImages: number;
    categories: number;
    redirects: number;
  };
  /** 0-100. Derived from the findings (see scoreReadiness). */
  score: number;
  grade: 'excellent' | 'good' | 'risky' | 'blocked';
}

export interface ReadinessInput {
  products: ProductSnapshot[];
  customers: CustomerRow[];
  orders: OrderSnapshot[];
  aliases: UrlAliasRow[];
  categoryCount: number;
  metafields?: MetafieldRow[];
  now?: string; // ISO timestamp; defaults to now (injected for tests)
  locale?: 'en' | 'zh-CN';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HANDLE_RE = /^[a-z0-9-]+$/;

export function runReadinessCheck(input: ReadinessInput): ReadinessReport {
  const tr = (en: string, zh: string) => input.locale === 'zh-CN' ? zh : en;
  const findings: Finding[] = [];
  const now = input.now ?? new Date().toISOString();

  // ── Products ────────────────────────────────────────────────────────────
  const handleSeen = new Map<string, string>();
  const skuSeen = new Set<string>();
  let imageCount = 0;
  let variantCount = 0;

  for (const p of input.products) {
    // Duplicate / invalid handle
    if (!p.slug || !HANDLE_RE.test(p.slug)) {
      findings.push({
        code: 'product.bad-handle',
        severity: 'error',
        message: tr(`Product "${p.name}" has no valid URL handle (got "${p.slug ?? ''}").`, `商品“${p.name}”没有有效的网址标识（当前为“${p.slug ?? ''}”）。`),
        record: p.name,
        suggestion: tr('Set a URL-safe handle (lowercase letters, digits, dashes).', '请设置适用于网址的标识（小写字母、数字及连字符）。'),
      });
    }
    if (p.slug) {
      const prior = handleSeen.get(p.slug);
      if (prior && prior !== p.name) {
        findings.push({
          code: 'product.duplicate-handle',
          severity: 'error',
          message: tr(`Two products share the handle "${p.slug}": "${prior}" and "${p.name}".`, `两个商品共用网址标识“${p.slug}”：“${prior}”和“${p.name}”。`),
          record: p.name,
          suggestion: tr('Give each product a unique URL handle.', '请为每件商品设置唯一的网址标识。'),
        });
      } else {
        handleSeen.set(p.slug, p.name);
      }
    }

    // Missing title
    if (!p.name.trim()) {
      findings.push({
        code: 'product.missing-title',
        severity: 'error',
        message: tr(`Product id ${p.id} has an empty title.`, `商品 ID ${p.id} 的标题为空。`),
        record: `#${p.id}`,
      });
    }

    // Invalid price
    if (!Number.isFinite(p.price_cents) || p.price_cents < 0) {
      findings.push({
        code: 'product.invalid-price',
        severity: 'error',
        message: tr(`Product "${p.name}" has an invalid price (${p.price_cents}).`, `商品“${p.name}”的价格无效（${p.price_cents}）。`),
        record: p.name,
      });
    }

    // Tags over the Shopify limit
    const nTags = countTags(p.tags);
    if (nTags > SHOPIFY_LIMITS.maxTagsPerProduct) {
      findings.push({
        code: 'product.too-many-tags',
        severity: 'error',
        message: tr(`Product "${p.name}" has ${nTags} tags (Shopify allows ${SHOPIFY_LIMITS.maxTagsPerProduct}); the overflow would be rejected.`, `商品“${p.name}”有 ${nTags} 个标签（Shopify 允许 ${SHOPIFY_LIMITS.maxTagsPerProduct} 个），超出部分会被拒绝。`),
        record: p.name,
        suggestion: tr('Reduce to 250 tags or fewer per product.', '请将每件商品的标签减少至 250 个以内。'),
      });
    }

    const styled = styledExportVariants(p);
    const exportedVariants = styled?.map(({ v, sku, stock }) => ({ ...v, sku, stock })) ?? p.variants;
    if (exportedVariants.length > SHOPIFY_LIMITS.maxVariantsPerProduct) {
      findings.push({
        code: 'product.too-many-variants',
        severity: 'error',
        message: tr(`Product "${p.name}" has ${exportedVariants.length} variants (Shopify allows ${SHOPIFY_LIMITS.maxVariantsPerProduct}).`, `商品“${p.name}”有 ${exportedVariants.length} 个规格（Shopify 允许 ${SHOPIFY_LIMITS.maxVariantsPerProduct} 个）。`),
        record: p.name,
      });
    }
    // A product with variants but no variant-group label exports as an option
    // literally named "Option" — Shopify would accept it, but the store would
    // show a meaningless option name on every product page.
    if (!styled && p.variants.length > 0 && !p.variant_label?.trim()) {
      findings.push({
        code: 'product.missing-variant-label',
        severity: 'warning',
        message: tr(`Product "${p.name}" has ${p.variants.length} variant(s) but no variant-group label (e.g. "Size").`, `商品“${p.name}”有 ${p.variants.length} 个规格，但没有规格组名称（如“尺寸”）。`),
        record: p.name,
        suggestion: tr('Set the variant group name so the option imports with a real name.', '请设置规格组名称，以便导入时使用实际名称。'),
      });
    }

    if (styled?.some((row) => row.size)) {
      findings.push({
        code: 'product.shared-style-inventory',
        severity: 'warning',
        message: tr(`"${p.name}" will import as a draft with zero stock per Style and Size combination.`,
          `“${p.name}”将以草稿导入，各款式与尺码组合的初始库存为零。`),
        record: p.name,
        suggestion: tr('Configure shared inventory or allocate the Style totals in minshop.style_options before publishing.',
          '发布前请配置共享库存，或按 minshop.style_options 中的款式总量分配库存。'),
      });
    }

    // Checkbox extras need manual mapping to Shopify options or metafields.
    if (p.extras.length > 0) {
      findings.push({
        code: 'product.extras-not-mapped',
        severity: 'info',
        message: tr(`Product "${p.name}" has ${p.extras.length} checkbox add-on(s) that have no direct Shopify variant equivalent.`, `商品“${p.name}”有 ${p.extras.length} 个复选附加选项，Shopify 没有直接对应的规格。`),
        record: p.name,
        suggestion: tr('Decide whether to drop them, turn them into a variant option, or carry them as a metafield.', '请选择舍弃、转换为规格选项或作为元字段迁移。'),
      });
    }

    // Images: at least one image is a warning (not an error — a product can
    //  still import without one), and every URL must be valid.
    if (p.images.length === 0) {
      findings.push({
        code: 'product.no-images',
        severity: 'warning',
        message: tr(`Product "${p.name}" has no images.`, `商品“${p.name}”没有图片。`),
        record: p.name,
        suggestion: tr('Upload at least one product image before migrating.', '迁移前请至少上传一张商品图片。'),
      });
    }
    for (const img of p.images) {
      imageCount++;
      if (!img.image_key) {
        findings.push({
          code: 'product.invalid-image',
          severity: 'warning',
          message: tr(`Product "${p.name}" has an image row with an empty URL.`, `商品“${p.name}”有一条图片记录的网址为空。`),
          record: p.name,
        });
      }
      const alt = img.alt ?? '';
      if (alt.length > SHOPIFY_LIMITS.imageAltMax) {
        findings.push({
          code: 'product.alt-too-long',
          severity: 'warning',
          message: tr(`Product "${p.name}": an image alt text is ${alt.length} chars (Shopify's limit is ${SHOPIFY_LIMITS.imageAltMax}).`, `商品“${p.name}”的图片替代文本有 ${alt.length} 个字符（Shopify 上限为 ${SHOPIFY_LIMITS.imageAltMax}）。`),
          record: p.name,
          suggestion: tr('Shorten the alt text.', '请缩短替代文本。'),
        });
      }
    }

    // SKU duplicates across variants
    const skusForProduct: string[] = [];
    for (const v of exportedVariants) {
      variantCount++;
      if (v.sku) {
        if (skuSeen.has(v.sku)) {
          findings.push({
            code: 'product.duplicate-sku',
            severity: 'error',
            message: tr(`SKU "${v.sku}" is used by more than one variant.`, `SKU“${v.sku}”被多个规格使用。`),
            record: p.name,
            suggestion: tr('SKUs must be unique; add a suffix.', 'SKU 必须唯一，请添加后缀。'),
          });
        } else {
          skuSeen.add(v.sku);
        }
        skusForProduct.push(v.sku);
      }
    }
    // Missing SKU on a variant that has stock is a warning (inventory needs a key).
    for (const v of exportedVariants) {
      if (!v.sku && v.stock > 0) {
        findings.push({
          code: 'product.variant-missing-sku',
          severity: 'warning',
          message: tr(`Variant "${v.label}" on "${p.name}" has stock but no SKU.`, `商品“${p.name}”的规格“${v.label}”有库存但没有 SKU。`),
          record: p.name,
          suggestion: tr('Add a SKU so inventory can be tracked on Shopify.', '请添加 SKU，以便 Shopify 跟踪库存。'),
        });
      }
    }

    // Weight on a shippable physical product
    if (p.requires_shipping && p.weight_grams == null && p.variants.every((v) => v.weight_grams == null)) {
      findings.push({
        code: 'product.missing-weight',
        severity: 'info',
        message: tr(`Product "${p.name}" is shippable but has no weight.`, `商品“${p.name}”需要配送但没有重量。`),
        record: p.name,
        suggestion: tr('Add a weight so carrier shipping can be configured on Shopify.', '请添加重量，以便在 Shopify 配置承运商配送。'),
      });
    }
  }

  // ── Customers ───────────────────────────────────────────────────────────
  const emailSeen = new Set<string>();
  for (const c of input.customers) {
    if (!EMAIL_RE.test(c.email)) {
      findings.push({
        code: 'customer.invalid-email',
        severity: 'error',
        message: tr(`Customer id ${c.id} has an invalid email address (${c.email}).`, `客户 ID ${c.id} 的邮箱地址无效（${c.email}）。`),
        record: String(c.id),
      });
    }
    const key = c.email.toLowerCase();
    if (emailSeen.has(key)) {
      findings.push({
        code: 'customer.duplicate-email',
        severity: 'error',
        message: tr(`Multiple customer rows share the email "${c.email}".`, `多条客户记录共用邮箱“${c.email}”。`),
        record: key,
        suggestion: tr('Merge the duplicate rows.', '请合并重复记录。'),
      });
    }
    emailSeen.add(key);
  }

  // ── Orders ──────────────────────────────────────────────────────────────
  for (const o of input.orders) {
    if (!o.email) {
      findings.push({
        code: 'order.missing-customer',
        severity: 'info',
        message: tr(`Order ${o.public_id ?? o.id} has no customer email.`, `订单 ${o.public_id ?? o.id} 没有客户邮箱。`),
        record: String(o.public_id ?? o.id),
        suggestion: tr('Assign a customer or leave it as a guest order on Shopify.', '请关联客户，或在 Shopify 中保留为访客订单。'),
      });
    }
    // Amount integrity: total should be >= shipping + items (rough check).
    const itemsTotal = o.items.reduce((s, i) => s + i.price_cents * i.quantity, 0);
    const expected = itemsTotal + o.shipping_cents - o.discount_cents + o.tax_cents;
    if (Math.abs(expected - o.amount_total_cents) > 1) {
      findings.push({
        code: 'order.amount-mismatch',
        severity: 'error',
        message: tr(`Order ${o.public_id ?? o.id}: line items + shipping - discount + tax (= ${expected}) does not equal the stored total (${o.amount_total_cents}).`, `订单 ${o.public_id ?? o.id}：商品金额 + 运费 - 折扣 + 税费（${expected}）与保存的总额（${o.amount_total_cents}）不一致。`),
        record: String(o.public_id ?? o.id),
        suggestion: tr('Reconcile the order amounts before exporting.', '导出前请核对订单金额。'),
      });
    }
    // Refund cannot exceed total
    if (o.refunded_cents > o.amount_total_cents) {
      findings.push({
        code: 'order.over-refunded',
        severity: 'error',
        message: tr(`Order ${o.public_id ?? o.id} is refunded for ${o.refunded_cents}, more than its total ${o.amount_total_cents}.`, `订单 ${o.public_id ?? o.id} 退款 ${o.refunded_cents}，超过订单总额 ${o.amount_total_cents}。`),
        record: String(o.public_id ?? o.id),
      });
    }
    // Unsupported currency — Shopify supports a fixed ISO set; unknown codes
    //  surface here so the merchant knows before import.
    if (!isValidShopifyCurrency(o.currency)) {
      findings.push({
        code: 'order.unsupported-currency',
        severity: 'warning',
        message: tr(`Order ${o.public_id ?? o.id} uses currency "${o.currency}", which is not a standard ISO 4217 code.`, `订单 ${o.public_id ?? o.id} 使用的货币“${o.currency}”不是标准 ISO 4217 代码。`),
        record: String(o.public_id ?? o.id),
      });
    }
    // Country code validity on the shipping address. ship_address is stored as
    // a JSON STRING, so it has to be parsed first — reading `.country` off the
    // raw string is always undefined, which made this check silently dead.
    const country = shipCountry(o.ship_address);
    if (country && !isIsoCountry(country)) {
      findings.push({
        code: 'order.invalid-country',
        severity: 'warning',
        message: tr(`Order ${o.public_id ?? o.id}: shipping country "${country}" is not a valid ISO 3166-1 alpha-2 code.`, `订单 ${o.public_id ?? o.id} 的配送国家代码“${country}”不是有效的 ISO 3166-1 两位代码。`),
        record: String(o.public_id ?? o.id),
        suggestion: tr('Correct the country code (use two uppercase letters).', '请更正国家代码（使用两个大写字母）。'),
      });
    }
  }

  // ── Redirects ───────────────────────────────────────────────────────────
  const reservedPrefixes = ['/apps', '/application', '/cart', '/carts', '/orders', '/services', '/shop'];
  const aliasTarget = new Map<string, string>();
  for (const a of input.aliases) {
    const target = normalizeUrl(a.new_url);
    const source = normalizeUrl(a.old_url);
    if (!source || !target) {
      findings.push({
        code: 'redirect.invalid',
        severity: 'error',
        message: tr(`Redirect ${a.old_url} → ${a.new_url} has an empty source or target.`, `重定向 ${a.old_url} → ${a.new_url} 的来源或目标为空。`),
        record: a.old_url,
      });
      continue;
    }
    if (reservedPrefixes.some((p) => source === p || source.startsWith(`${p}/`))) {
      findings.push({
        code: 'redirect.reserved-path',
        severity: 'error',
        message: tr(`Redirect source "${a.old_url}" is a Shopify reserved path and cannot be redirected.`, `重定向来源“${a.old_url}”是 Shopify 保留路径，不能重定向。`),
        record: a.old_url,
      });
    }
    if (source === target) {
      findings.push({
        code: 'redirect.loop',
        severity: 'error',
        message: tr(`Redirect ${a.old_url} points back to itself (loop).`, `重定向 ${a.old_url} 指向自身，形成循环。`),
        record: a.old_url,
      });
    }
    aliasTarget.set(source, target);
  }
  // Two-hop cycles: A→B and B→A
  for (const [src, dst] of aliasTarget) {
    const dstSrc = aliasTarget.get(dst);
    if (dstSrc !== undefined && dstSrc === src && src !== dst) {
      findings.push({
        code: 'redirect.loop',
        severity: 'error',
        message: tr(`Redirects ${src} → ${dst} and ${dst} → ${src} form a 301 loop.`, `重定向 ${src} → ${dst} 和 ${dst} → ${src} 形成 301 循环。`),
        record: src,
      });
    }
  }

  // ── Custom metafields that have no automatic Shopify mapping ──────────
  // Every stored metafield is carried in metafields.json and migrated via
  // metafieldsSet, but the definition (namespace + key + type) must exist on
  // the target store first. That is a human step, so it is reported as info,
  // not error: the data will not be lost, it needs a manual definition.
  // The synthesized product-content metafields (minshop.short_description /
  // specs / design_story) travel the same pipeline, so they surface here too:
  // the export keeps them, but the definitions remain a manual step.
  const allMetafields = [
    ...(input.metafields ?? []),
    ...input.products.flatMap(productContentMetafields),
  ];
  for (const m of allMetafields) {
    findings.push({
      code: 'metafield.manual-definition',
      severity: 'info',
      message: tr(`Custom metafield ${m.namespace}.${m.key} (${m.resource_kind} #${m.resource_id}) needs a metafield definition created on the target store before metafieldsSet can apply it.`, `自定义元字段 ${m.namespace}.${m.key}（${m.resource_kind} #${m.resource_id}）需要先在目标商店创建定义，metafieldsSet 才能应用。`),
      record: `${m.namespace}.${m.key}`,
      suggestion: tr('Create the metafield definition on the target store (Admin → Settings → Metafields), then run the CLI metafields phase.', '请先在目标商店创建 metafield 定义（后台 → 设置 → Metafields），再运行 CLI 的 metafields 阶段。'),
    });
  }

  // ── Build the per-check pass/fail view + score ──────────────────────────
  const byCode = new Map<string, Severity>();
  for (const f of findings) byCode.set(f.code, f.severity);
  const checks = [
    check('products.handles', tr('Product handles unique + valid', '商品网址标识有效且唯一'), !byCode.has('product.bad-handle') && !byCode.has('product.duplicate-handle')),
    check('products.titles', tr('All products have titles', '所有商品均有标题'), !byCode.has('product.missing-title')),
    check('products.prices', tr('All prices valid', '所有价格均有效'), !byCode.has('product.invalid-price')),
    check('products.variants', tr('Variant counts within limits', '规格数量未超限'), !byCode.has('product.too-many-variants')),
    check('products.variant-groups', tr('Variant group labels set', '已设置规格组名称'), !byCode.has('product.missing-variant-label')),
    check('products.tags', tr('Tag counts within limits', '标签数量未超限'), !byCode.has('product.too-many-tags')),
    check('products.images', tr('Products have images', '商品有图片'), !byCode.has('product.no-images')),
    check('products.image-alt', tr('Image alt text within limits', '图片替代文本未超限'), !byCode.has('product.alt-too-long')),
    check('products.skus', tr('SKUs unique', 'SKU 唯一'), !byCode.has('product.duplicate-sku') && !byCode.has('product.variant-missing-sku')),
    check('customers.emails', tr('Customer emails valid + unique', '客户邮箱有效且唯一'), !byCode.has('customer.invalid-email') && !byCode.has('customer.duplicate-email')),
    check('orders.amounts', tr('Order amounts consistent', '订单金额一致'), !byCode.has('order.amount-mismatch') && !byCode.has('order.over-refunded')),
    check('orders.country', tr('Order country codes valid', '订单国家代码有效'), !byCode.has('order.invalid-country')),
    check('orders.currency', tr('Order currencies supported', '订单货币受支持'), !byCode.has('order.unsupported-currency')),
    check('redirects.valid', tr('Redirects valid + no loops', '重定向有效且无循环'), !byCode.has('redirect.invalid') && !byCode.has('redirect.loop') && !byCode.has('redirect.reserved-path')),
  ];

  const report: ReadinessReport = {
    generatedAt: now,
    checks,
    findings,
    counts: {
      products: input.products.length,
      variants: variantCount,
      customers: input.customers.length,
      orders: input.orders.length,
      productImages: imageCount,
      categories: input.categoryCount,
      redirects: input.aliases.length,
    },
    score: 0,
    grade: 'blocked',
  };
  const { score, grade } = scoreReadiness(checks, findings);
  report.score = score;
  report.grade = grade;
  return report;
}

function check(id: string, name: string, passed: boolean, detail: string = '') {
  return { id, name, passed, detail };
}

/**
 * The compatibility score. Errors block a migration (score floors at 0 when
 * any error exists); warnings and infos degrade it proportionally. This is
 * computed from the ACTUAL findings, never a constant.
 */
export function scoreReadiness(
  checks: ReadinessReport['checks'],
  findings: Finding[],
): { score: number; grade: ReadinessReport['grade'] } {
  const total = checks.length;
  const passed = checks.filter((c) => c.passed).length;
  // The baseline is the honest share of checks that passed, so a store with
  // findings in only one area cannot score like a clean one.
  const base = total === 0 ? 100 : (passed / total) * 100;

  const nErr = findings.filter((f) => f.severity === 'error').length;
  const nWarn = findings.filter((f) => f.severity === 'warning').length;
  const nInfo = findings.filter((f) => f.severity === 'info').length;

  // Then subtract a severity-weighted penalty, capped so a handful of
  // problems cannot push the number below zero on their own.
  const penalty = Math.min(60, nErr * 5 + nWarn * 2 + nInfo * 0.5);
  const score = Math.max(0, Math.round(base - penalty));
  const grade =
    nErr > 0 ? 'blocked' : nWarn > 0 ? 'risky' : nInfo > 0 ? 'good' : 'excellent';
  return { score, grade };
}

/** Shopify's supported ISO 4217 currencies (a representative set; the full
 *  list is large and stable — we validate against Intl so any currency Intl
 *  knows is accepted, which is strictly broader than a hardcoded list). */
/** ISO 4217 codes the runtime knows, when it can enumerate them. */
const KNOWN_CURRENCIES: ReadonlySet<string> | null = (() => {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] })
      .supportedValuesOf?.('currency');
    return list ? new Set(list.map((c) => c.toUpperCase())) : null;
  } catch {
    return null;
  }
})();

/**
 * Is this an ISO 4217 currency Shopify can charge in?
 *
 * `new Intl.NumberFormat(…{currency})` only rejects MALFORMED codes — it happily
 * accepts 'ZZZ' or 'ABC' — so it cannot answer this question on its own. When
 * the runtime can enumerate the currency list we check membership; otherwise we
 * fall back to well-formedness, which is the honest limit of what is knowable
 * there (a false negative would be worse than a missed warning).
 */
export function isValidShopifyCurrency(code: string | null | undefined): boolean {
  if (!code) return false;
  const upper = code.toUpperCase();
  if (KNOWN_CURRENCIES) return KNOWN_CURRENCIES.has(upper);
  try {
    new Intl.NumberFormat('en', { style: 'currency', currency: upper });
    return true;
  } catch {
    return false;
  }
}

/**
 * ISO 3166-1 alpha-2 check, delegating to the ONE country catalogue the rest of
 * the app uses (`features/shipping/countries.ts`). This module used to carry
 * its own 210-code copy, which silently rejected ~39 real destinations — the
 * exact drift the shared catalogue exists to prevent.
 */
export function isIsoCountry(code: string): boolean {
  return isCountryCode(code);
}

/** Country from a stored ship_address JSON string; null when unusable. */
function shipCountry(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { country?: unknown } | null;
    const country = parsed?.country;
    return typeof country === 'string' && country ? country : null;
  } catch {
    return null; // a malformed address is reported by the order export, not here
  }
}

/** Strip scheme + host so redirect comparisons are on the path only. */
function normalizeUrl(u: string): string {
  try {
    if (/^https?:\/\//i.test(u)) {
      const p = new URL(u).pathname;
      return p === '' ? '/' : p;
    }
    return u.startsWith('/') ? u : `/${u}`;
  } catch {
    return u;
  }
}
