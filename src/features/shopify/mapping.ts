import { REDIRECT_CSV_HEADERS, SHOPIFY_LIMITS } from './types';
import { encodeCsvDocument } from './csv';
import { encodeProductsCsv, productContentMetafields, type ProductExportContext } from './products';
import { encodeCustomersCsv } from './customers';
import { encodeOrdersJsonl } from './orders';
import { encodeRedirectsCsv, encodeInventoryCsv, inventoryRows } from './redirects';
import { renderMarkdown } from '../pages/markdown.ts';
import type {
  ProductSnapshot,
  CustomerRow,
  OrderSnapshot,
  UrlAliasRow,
  MetafieldRow,
} from './db';
import type { Category } from '../categories/db';
import type { Page } from '../pages/db';

/**
 * Pure mapping: pre-fetched snapshots → every file in the migration package.
 *
 * No DB, no R2, no crypto, no `cloudflare:workers` import — each builder is a
 * plain function on data so it is unit-tested directly. The service
 * (export.ts) pages the database, feeds these builders, and stores the
 * results. Splitting the two keeps the Workers-only R2/upload code out of
 * the testable core.
 *
 * File kinds the export package carries (see docs/shopify-migration.md):
 *   products.csv / customers.csv / inventory.csv / redirects.csv — Shopify
 *   OFFICIAL import formats, importable straight into the admin.
 *   orders.jsonl / collections.json / reviews.json / pages.json /
 *   blogs.json / discounts.json / metafields.json / media-manifest.json —
 *   INTERMEDIATE formats. They are NOT Shopify import files: the notes in each
 *   file and in README.md say which Admin GraphQL API mutates rebuilds them.
 */

export interface MappingInput {
  products: ProductSnapshot[];
  customers: CustomerRow[];
  orders: OrderSnapshot[];
  aliases: UrlAliasRow[];
  categories: Category[];
  pages: Page[];
  metafields: MetafieldRow[];
  /** Media library rows (image_key, mime, size, dimensions). */
  media: Array<{
    image_key: string;
    mime_type: string | null;
    size_bytes: number | null;
    width: number | null;
    height: number | null;
  }>;
  /** Inventory location name for inventory.csv (Shopify default = "Shopify"). */
  locationName?: string;
  /** Store currency for money conversion in the customer export. */
  currency: string;
  /** Absolute base for image URLs (IMAGE_BASE_URL or store origin). */
  imageBaseUrl: string;
  storeName: string;
}

/** The full file set, keyed by file name. */
export interface ExportFiles {
  [fileName: string]: string;
}

export interface BuiltExport {
  files: ExportFiles;
  /** Record counts for manifest.json + the admin UI. */
  counts: {
    products: number;
    variants: number;
    customers: number;
    orders: number;
    productImages: number;
    categories: number;
    pages: number;
    redirects: number;
    metafields: number;
  };
}

/** The export format version — bump on any header or schema change. */
export const MIGRATION_EXPORT_VERSION = '1.0';

/**
 * Build the complete file set. The caller passes ALL data for the store;
 * large stores page through the DB and accumulate snapshots before calling
 * this, so the mapping itself stays a single pure pass.
 */
export function buildExportPackage(input: MappingInput): BuiltExport {
  const ctx: ProductExportContext = {
    imageBaseUrl: input.imageBaseUrl,
    storeName: input.storeName,
  };
  const files: ExportFiles = {};

  // ── Official import formats ─────────────────────────────────────────
  files['products.csv'] = encodeProductsCsv(input.products, ctx);
  files['customers.csv'] = encodeCustomersCsv(input.customers, input.currency);
  // The consent INSTANTS have no column in Shopify's official customer CSV.
  // They are exported beside it so the migration CLI can pass the real
  // `consentUpdatedAt` instead of pretending the consent was given on the
  // migration date; a customer with no recorded instant keeps null.
  files['customers-consent.json'] = buildCustomersConsentJson(input.customers);
  files['inventory.csv'] = encodeInventoryCsv(
    input.products,
    input.locationName ?? 'Shopify',
  );
  files['redirects.csv'] = encodeRedirectsCsv(input.aliases);

  // ── Intermediate formats (API-migrated, never admin-imported) ───────
  files['orders.jsonl'] = encodeOrdersJsonl(input.orders);
  files['collections.json'] = buildCollectionsJson(input);
  files['reviews.json'] = buildReviewsJson();
  files['pages.json'] = buildPagesJson(input.pages, input.imageBaseUrl);
  files['blogs.json'] = buildBlogsJson();
  files['discounts.json'] = buildDiscountsJson(input.orders);
  // Stored metafields PLUS the per-product content that has no native CSV
  // column (short description / specs / design story) — one metafields.json,
  // so the CLI applies both through the same metafieldsSet step.
  const contentMetafields = input.products.flatMap(productContentMetafields);
  files['metafields.json'] = buildMetafieldsJson(
    [...input.metafields, ...contentMetafields],
    input.products,
  );
  files['media-manifest.json'] = buildMediaManifest(input, ctx);

  // ── Package metadata + human docs ───────────────────────────────────
  const counts = countRecords(input);
  files['manifest.json'] = JSON.stringify(
    {
      format_version: MIGRATION_EXPORT_VERSION,
      generated_at: new Date().toISOString(),
      source: { system: 'minshop', store_name: input.storeName, currency: input.currency },
      importable_directly: ['products.csv', 'customers.csv', 'inventory.csv', 'redirects.csv'],
      api_migration_required: [
        'orders.jsonl',
        'collections.json',
        'reviews.json',
        'pages.json',
        'blogs.json',
        'discounts.json',
        'metafields.json',
        'customers-consent.json',
      ],
      reference_only: ['media-manifest.json', 'manifest.json', 'README.md', 'migration-report.json'],
      // Listed AFTER the other files are known, and including the two written
      // below — a manifest that omits itself is a self-describing artifact that
      // describes itself wrongly.
      files: [...Object.keys(files), 'manifest.json', 'README.md'],
      counts,
    },
    null,
    2,
  );
  files['README.md'] = buildReadme(input, counts);

  return { files, counts };
}

function countRecords(input: MappingInput) {
  let variants = 0;
  let productImages = 0;
  for (const p of input.products) {
    variants += p.variants.length;
    productImages += p.images.length;
  }
  return {
    products: input.products.length,
    variants,
    customers: input.customers.length,
    orders: input.orders.length,
    productImages,
    categories: input.categories.length,
    pages: input.pages.length,
    redirects: input.aliases.length,
    metafields: input.metafields.length + input.products.reduce(
      (n, p) => n + productContentMetafields(p).length,
      0,
    ),
  };
}

/** Categories → Shopify collections. Each is created by the migration CLI
 *  together with its member products (Collection API, not CSV: the official
 *  product CSV's Collection column is left empty). Nesting is not created. */
function buildCollectionsJson(input: MappingInput): string {
  const bySlug = new Map<string, ProductSnapshot[]>();
  for (const p of input.products) {
    for (const c of p.categories) {
      const list = bySlug.get(c.slug) ?? [];
      list.push(p);
      bySlug.set(c.slug, list);
    }
  }
  const collections = input.categories.map((c) => ({
    kind: 'category',
    source_id: c.id,
    handle: c.slug,
    title: c.name,
    /** Carried for reference only. The CSV cannot express a parent, and the
     *  CLI creates flat collections — the hierarchy is set by hand afterwards. */
    parent_id: c.parent_id,
    migration: {
      target_api: 'collectionCreate + publishablePublish (Admin GraphQL)',
      note: 'tools/shopify-migrate creates each collection together with the products in ' +
        'product_handles (resolved by handle) in ONE collectionCreate, so a collection is ' +
        'never left half-filled, then publishes it to the Online Store (new collections are ' +
        'unpublished by default). It does not nest: set the hierarchy from parent_id by hand.',
    },
    product_handles: (bySlug.get(c.slug) ?? []).map((p) => p.slug || p.name),
  }));
  return JSON.stringify(
    {
      format: 'minshop-collections/v1',
      importable_directly: false,
      collections,
    },
    null,
    2,
  );
}

/**
 * Customer marketing consent with the ORIGINAL instants.
 *
 * Shopify's customer CSV has yes/no columns only, so the CLI used to record
 * every consent at send time. The store does keep the real instant (migration
 * 0040's `*_opted_at` columns); this file carries it, and `null` means the store
 * genuinely has no recorded time — never a fabricated one.
 */
function buildCustomersConsentJson(customers: CustomerRow[]): string {
  const rows = customers
    .filter((c) => c.accepts_email_marketing === 'yes' || c.accepts_sms_marketing === 'yes')
    .map((c) => ({
      email: c.email,
      emailMarketing: c.accepts_email_marketing === 'yes',
      emailOptedAt: c.email_marketing_opted_at,
      smsMarketing: c.accepts_sms_marketing === 'yes',
      smsOptedAt: c.sms_marketing_opted_at,
    }));
  return JSON.stringify(
    {
      format: 'minshop-customers-consent/v1',
      importable_directly: false,
      migration: {
        target_api: 'customerEmailMarketingConsentUpdate / customerSmsMarketingConsentUpdate (Admin GraphQL)',
        note:
          'tools/shopify-migrate reads this file IN ADDITION to customers.csv: when an opted-at value ' +
          'is a valid instant it is sent as consentUpdatedAt, so the store records when consent was ' +
          'actually given. A null opted-at sends no timestamp and Shopify records the migration date; ' +
          'the package README repeats that. Marketing state is SUBSCRIBED for a yes row.',
      },
      customers: rows,
    },
    null,
    2,
  );
}

/** minshop stores no product reviews — exported honestly as an empty set. */
function buildReviewsJson(): string {
  return JSON.stringify(
    {
      format: 'minshop-reviews/v1',
      importable_directly: false,
      notes:
        'minshop does not store product reviews, so there is nothing to migrate. ' +
        'If you add reviews later, they would map to the productReviewCreate mutation ' +
        '(Admin GraphQL) keyed by the product handles in products.csv.',
      reviews: [],
    },
    null,
    2,
  );
}

/** Content pages → Shopify pages (Page API). */
function buildPagesJson(pages: Page[], imageBaseUrl: string): string {
  const data = pages
    .filter((p) => p.published)
    .map((p) => ({
      kind: 'page',
      source_public_id: p.public_id,
      handle: p.slug,
      title: p.title,
      /** minshop body is Markdown; the Page API takes HTML. This uses the SAME
       *  renderMarkdown() the storefront serves, so the migrated page is
       *  byte-identical to what shoppers see today — including the `html: false`
       *  escaping that makes a page body incapable of injecting script. */
      body_html: renderMarkdown(p.body_markdown, { baseUrl: imageBaseUrl }),
      published: true,
      source_updated_at: p.updated_at,
    }));
  return JSON.stringify(
    {
      format: 'minshop-pages/v1',
      importable_directly: false,
      migration: {
        target_api: 'pageCreate (Admin GraphQL)',
        note: 'One pageCreate per entry; the handle is the source slug, so /pages/<slug> ' +
          'URLs survive the move. The CLI creates pages; it does not update existing ones.',
      },
      pages: data,
    },
    null,
    2,
  );
}

/** minshop has no blog subsystem — exported honestly as an empty set. */
function buildBlogsJson(): string {
  return JSON.stringify(
    {
      format: 'minshop-blogs/v1',
      importable_directly: false,
      notes:
        'minshop has no blog/articles feature, so there is nothing to migrate. ' +
        'Any articles you add in Shopify afterwards map to the blogCreate / ' +
        'blogArticleCreate mutations (Admin GraphQL).',
      blogs: [],
      articles: [],
    },
    null,
    2,
  );
}

/** Discount history. minshop applies Stripe promo codes at checkout and
 *  snapshots the resulting discount on the order; the code DEFINITIONS live
 *  in the Stripe Dashboard, not in minshop, and cannot be migrated — the
 *  export records every applied discount so the history is complete. */
function buildDiscountsJson(orders: OrderSnapshot[]): string {
  const applied = orders
    .filter((o) => o.discount_cents > 0)
    .map((o) => ({
      order_public_id: o.public_id,
      discount_cents: o.discount_cents,
      currency: o.currency,
      created_at: o.created_at,
    }));
  return JSON.stringify(
    {
      format: 'minshop-discounts/v1',
      importable_directly: false,
      notes:
        'Promo-code definitions live in the Stripe Dashboard (or OpenNode/Lightning ' +
        'config) and cannot be exported — recreate them as Shopify discount codes ' +
        '(discountsCreate, Admin GraphQL). The applied-amount history below is the ' +
        'complete record of discounts actually taken.',
      applied_history: applied,
    },
    null,
    2,
  );
}

/** product_metafields → Shopify metafields.json (metafieldsSet, namespaced). */
function buildMetafieldsJson(metafields: MetafieldRow[], products: ProductSnapshot[]): string {
  const handleByProductId = new Map(products.map((p) => [p.id, p.slug || p.name]));
  const data = metafields.map((m) => {
    let value: unknown;
    try {
      value = JSON.parse(m.value_json);
    } catch {
      value = m.value_json;
    }
    return {
      kind: m.resource_kind,
      source_id: m.resource_id,
      /** For products, the target is the product handle in the new store. */
      target:
        m.resource_kind === 'product'
          ? { handle: handleByProductId.get(m.resource_id) ?? String(m.resource_id) }
          : { id: m.resource_id },
      namespace: m.namespace,
      key: m.key,
      value,
      migration: {
        target_api: 'metafieldsSet (Admin GraphQL)',
        note: 'Create the metafield definition on the target store first — the CLI only sets ' +
          'values. A set against a missing definition is recorded as ERROR and retried by ' +
          'the next run.',
      },
    };
  });
  return JSON.stringify({ format: 'minshop-metafields/v1', importable_directly: false, metafields: data }, null, 2);
}

/**
 * Media manifest: every R2 object the store references, with the public URL
 * Shopify needs (a Shopify import downloads images from the URLs in the CSV;
 * after the move the same keys can be uploaded to the Shopify CDN via the
 * productMediaUpdate / imageFetch mutation).
 */
function buildMediaManifest(input: MappingInput, ctx: ProductExportContext): string {
  const byKey = new Map(input.media.map((m) => [m.image_key, m]));
  const imgBase = ctx.imageBaseUrl.replace(/\/$/, '');
  const urlFor = (key: string) =>
    imgBase ? `${imgBase}/${key}` : `/images/${key}`;

  const referenced = new Set<string>();
  for (const p of input.products) for (const img of p.images) referenced.add(img.image_key);

  return JSON.stringify(
    {
      format: 'minshop-media/v1',
      importable_directly: false,
      notes:
        'Image URLs in products.csv point at the public base below. After importing, ' +
        'verify each image resolved; original R2 objects MUST be retained until every ' +
        'Shopify product shows the CDN copy (see README.md → media).',
      public_image_base: ctx.imageBaseUrl || null,
      items: [...referenced].map((key) => {
        const m = byKey.get(key);
        return {
          key,
          url: urlFor(key),
          mime_type: m?.mime_type ?? null,
          size_bytes: m?.size_bytes ?? null,
          width: m?.width ?? null,
          height: m?.height ?? null,
        };
      }),
    },
    null,
    2,
  );
}

function buildReadme(input: MappingInput, counts: Record<string, number>): string {
  const imgNote = input.imageBaseUrl
    ? `Product image URLs are absolute (${input.imageBaseUrl}/…). That base must stay publicly reachable until Shopify has finished downloading every image — it is the only pointer to the originals.`
    : `Product image URLs are root-relative (/images/…). Shopify downloads images from the URLs in the CSV, so it cannot fetch these: set IMAGE_BASE_URL (or the store's canonical origin) and re-export before importing. Nothing rewrites them later — the export is a snapshot, and the CLI never edits the CSV.`;
  return `# Shopify Migration Package

Generated by the minshop Shopify Migration Center on ${new Date().toISOString()}.
Format version: ${MIGRATION_EXPORT_VERSION}.

## What's in this package

| File | Type | How to use |
| --- | --- | --- |
| products.csv | Shopify official | Admin → Products → Import |
| customers.csv | Shopify official | Admin → Customers → Import |
| customers-consent.json | intermediate | tools/shopify-migrate CLI (original consent instants; read beside customers.csv) |
| inventory.csv | Shopify official | Admin → Inventory → Import (location "${input.locationName ?? 'Shopify'}") |
| redirects.csv | Shopify official | Admin → Content → URL redirects → Import |
| orders.jsonl | intermediate | NOT migrated by the CLI yet — rebuild by hand (see "Before you import") |
| collections.json | intermediate | tools/shopify-migrate CLI (collectionCreate with its products, then published to the Online Store) |
| reviews.json | intermediate | nothing to migrate (no reviews stored) |
| pages.json | intermediate | tools/shopify-migrate CLI (Page API) |
| blogs.json | intermediate | nothing to migrate (no blog feature) |
| discounts.json | intermediate | recreate codes in Shopify; history recorded |
| metafields.json | intermediate | tools/shopify-migrate CLI (metafieldsSet; includes the minshop.* product content below) |
| media-manifest.json | reference | image inventory + public URLs |
| migration-report.json | reference | readiness check results (in the ZIP when checked) |
| manifest.json | reference | counts + file listing + format version |

## Import order (Shopify's documented sequence)

1. **Products** (products.csv) — first, so later imports can reference them.
2. **Customers** (customers.csv).
3. **Inventory** (inventory.csv) — after products exist.
   Products with both Style and Size import as drafts with zero stock per combination.
   Use the shared totals in the \`minshop.style_options\` product metafield to configure pooled
   inventory or allocate quantities before publishing. The metafield also contains Style
   descriptions, additional photo assignments, and custom-size settings.
4. **URL redirects** (redirects.csv).
5. **The CLI** (tools/shopify-migrate): collections, customer marketing consent,
   pages and metafields. It records every landed write in a checkpoint and
   retries what failed, and it stops if Shopify serves another Admin API
   version than the one its requests were checked against. Collections are
   published to the Online Store, and the exit status is 0 only when nothing
   failed and nothing is pending. Those requests have NOT been verified against
   a real store yet: run --dry-run, then a single phase, against a development
   store first.

   Customer consent timestamps come from **customers-consent.json**, not from the
   official CSV (which has yes/no columns only). Where the store recorded no
   instant, the entry is \`null\`: the CLI then sends no \`consentUpdatedAt\` and
   Shopify records the migration date. The file is never invented — a missing
   instant stays missing.

## Product content that lives outside the CSV

The official product CSV has one Description column and one Tags column, so the
per-product content authored for the minshop product page rides
**metafields.json** under the \`minshop\` namespace instead — nothing is merged
into Description, and nothing is written twice:

- \`minshop.short_description\` — plain text; the short intro shown under the price.
- \`minshop.specs\` — a JSON array of \`{name, value}\` rows (the Specs section).
- \`minshop.design_story\` — Markdown source (the About-the-design section).
- Material tags need no metafield: they are the CSV's \`Tags\` column verbatim.

After importing products.csv, create the three metafield definitions on the
target store (single-line text / JSON / multi-line text) and run the CLI's
metafieldsSet step. A default Shopify theme does NOT display these
automatically — surface them with a theme section/metafield block, or paste the
design story into the product description by hand if you prefer.

## Before you import

- ${imgNote}
- The readiness check (migration-report.json) lists issues by severity; fix
  **error** findings first, review **warning**s, and decide the **info**
  items by hand.
- Customer password hashes are excluded from the export. After the move,
  customers use Shopify account activation or sign-in
  (see docs/shopify-migration-checklist.md).
- Historical orders are NOT migrated by the CLI: its orders phase refuses to
  run and creates nothing, so nothing re-charges a card, re-allocates
  inventory, or emails the customer. orders.jsonl is the complete record
  (line items, totals, discounts, taxes, refunds) to rebuild them from.

## What is NOT migrated

- Payment card data, provider tokens, live sessions, Stripe account linkage
  (Shopify Payments or a new Stripe account on the target store).
- The old theme/storefront code (Shopify replaces it with a theme).
- Historical orders (above), and the nesting of collections: collections.json
  carries parent_id, but the CLI creates flat collections — set the hierarchy
  by hand in the Shopify admin.
- See docs/shopify-migration.md → "What cannot be fully migrated".

## Counts at export time

${Object.entries(counts)
  .map(([k, v]) => `- ${k}: ${v}`)
  .join('\n')}

Shopify limits that apply: ${SHOPIFY_LIMITS.maxVariantsPerProduct} variants per product,
${SHOPIFY_LIMITS.maxTagsPerProduct} tags per product, ${SHOPIFY_LIMITS.redirectLimitFree.toLocaleString()} URL
redirects on a non-Plus plan.
`;
}

/** The redirect CSV header (exported for consumers/tests). */
export { REDIRECT_CSV_HEADERS };

/** Re-exported so the service can stream inventory rows page by page. */
export { inventoryRows };
