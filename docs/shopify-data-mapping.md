# Shopify data mapping — field by field

Every column and field the migration writes, where it comes from in minshop,
and what happens when the source value is missing.

Sources for the target formats (all fetched 2025-06, before implementation —
the header strings are the ones Shopify's importer actually matches, which
differ from the human-readable names in the help tables):

- products — `help.shopify.com/cdn/shopifycloud/product-knowledge/production/csv/product_template.csv`
- customers — `help.shopify.com/en/manual/customers/import-export-customers`
- redirects — `…/production/csv/sample-redirect-template.csv`
- inventory — `help.shopify.com/en/manual/inventory-and-locations/setup/inventory-csv`
- orders — `shopify.dev/docs/api/admin-graphql` → `orderCreate`
- customer marketing consent — `shopify.dev` → the mutations `customerEmailMarketingConsentUpdate` and `customerSmsMarketingConsentUpdate` (the `customerUpdate` page sends consent to these two)

## Format rules that apply to every CSV

| Rule | Why |
| --- | --- |
| UTF-8 with a BOM (products, customers, inventory) | Excel opens a BOM-less UTF-8 CSV as Latin-1 and mangles non-ASCII names. Redirects skip the BOM: that file is small, ASCII-only, and some tools byte-compare it. |
| CRLF line endings | RFC 4180; what Shopify's own templates use. |
| Money in **major units**, no symbol (`19.99`) | Shopify's import parses a decimal number. Integer minor units would import 1999 as nineteen ninety-nine. Zero-decimal currencies (JPY) write `1000`, three-decimal (BHD) write `1.000` — the scale comes from `money.ts`, never a hardcoded `100`. |
| Values are derived from stored minor units at export time | No rounding happens during the move. |
| Formula-injection guard | A field starting with `=`, `+`, `@`, or `-` followed by a non-digit is prefixed with `'`, so a merchant's `=SUM(...)` note cannot become a live formula in Excel. Numeric columns (prices, quantities, URLs) are exempt — a quote on a price would import as text. |

## products.csv — 61 columns

Product-level fields appear **only on the first row of a product**. Variant
fields repeat on every row. `URL handle` repeats on every row so the importer
can group them. Extra images get their own handle-only rows.

| Shopify column | minshop source | Notes |
| --- | --- | --- |
| Title | `products.name` | |
| URL handle | `products.slug` | Validated by the readiness check (`[a-z0-9-]+`); must be unique. |
| Description | `products.description` | Plain text → HTML: escaped, one `<p>` per blank-line block, `<br>` per single newline. No script can survive. |
| Vendor | `products.vendor` | Falls back to the store name, so an import never shows a blank vendor. |
| Product category | first `categories[].name` | Shopify's taxonomy wants a full path; a leaf category name still imports (as a custom type). |
| Type | `products.product_type` | |
| Tags | `products.tags` | Comma-separated, max 250 (enforced as an `error` finding). |
| Published on online store | `products.active` | `TRUE` / `FALSE`. |
| Status | `products.active` | `active` / `draft`. |
| SKU | `product_variants.sku` | Empty for a variant with no SKU (the readiness check warns when it has stock). A product with **no variants** exports `prod-<id>` — the same synthetic key `inventory.csv` uses, so its stock matches on import instead of being dropped. |
| Variant Barcodes | `product_variants.barcode` ?? `products.barcode` | Shopify accepts several per variant (`ean:…; upc:…`); minshop stores the primary. |
| Option1 name / value | `products.variant_label` / `product_variants.label` | `Default Title` for a product with no variants. A product that HAS variants but no group label falls back to `Option` and is reported as a warning — `Default Title` there would create an option of that literal name. Options 2 and 3 stay empty: minshop has one option axis. |
| Option1/2/3 Linked To | — | Empty; only relevant for metafield- or catalog-linked options. |
| Price | `variants.price_cents` ?? `products.price_cents` | Major units. |
| Compare-at price | `variants.compare_at_cents` ?? `products.compare_at_cents` | NULL ⇒ empty cell (no compare-at shown). |
| Cost per item | `variants.cost_cents` ?? `products.cost_cents` | Empty when unknown — not `0.00`, which would read as a real zero margin. |
| Charge tax | — | Always `TRUE`; tax config is re-done on the target anyway. |
| Inventory tracker | — | Always `shopify`. |
| Inventory quantity | `variants.stock` ?? `products.stock` | |
| Continue selling when out of stock | — | Always `DENY`, matching minshop's hard stock ceiling. |
| Weight value (grams) / Weight unit | `variants.weight_grams` ?? `products.weight_grams` | Grams + `g`. Omitted entirely when NULL — a missing weight is reported as `info`, never exported as 0. |
| Requires shipping | `products.requires_shipping` | `TRUE` / `FALSE`; digital products export as `FALSE`. |
| Fulfillment service | — | Always `manual`. |
| Product image URL | first image, then one extra row per additional image | Absolute: `IMAGE_BASE_URL` when configured (an R2 custom domain / CDN that serves keys at its root), else `<store origin>/images/<key>`. Shopify downloads the image from this URL, so it must be publicly reachable. |
| Image position | `product_images.position + 1` | Shopify is 1-based. |
| Image alt text | `product_images.alt` | Max 512 chars (`warning` when longer). |
| Variant image URL | — | Empty: minshop's variant→image link is exhausted by the product gallery position, so a variant-specific image is not advertised rather than advertised wrongly. |
| Gift card | — | Always `FALSE`. |
| SEO title / description | `products.seo_title` / `seo_description`, clipped to 70 / 320 | Clipped, not dropped, so a long value still lands. |
| Tax code, unit-price measures, Packed dimensions, Google Shopping columns, Color metafield | — | Empty. minshop stores none of them; the readiness report does not pretend otherwise. |

## inventory.csv — 5 columns

| Column | Source | Notes |
| --- | --- | --- |
| SKU | `product_variants.sku` | **Required.** A variant without a SKU is skipped: Shopify matches inventory by SKU, so a blank-SKU row is a silent no-op that looks successful. The readiness check reports those variants instead. |
| Location | export option, default `Shopify` | |
| Bin name | — | Empty; minshop has no bin tracking. |
| On hand (current) | — | Always empty: the target store has no prior inventory to validate against (the documented fresh-import pattern). |
| On hand (new) | `variants.stock` | For a product with no variants, a `prod-<id>` row carries the product-level stock. |

## customers.csv — 20 columns

| Column | Source | Notes |
| --- | --- | --- |
| First Name / Last Name | `customers.first_name` / `last_name` | |
| Email | `customers.email` | Required, and unique. |
| Accepts Email Marketing / SMS Marketing | `customers.accepts_email_marketing` / `accepts_sms_marketing` | `yes`/`no` pass through; anything else (including NULL) is blank, which Shopify reads as "no consent" — the privacy-safe default. The CLI's `customers` phase then records the consent of those who opted in through the dedicated consent mutations, so the subscribed state does not depend on how the importer treats this column. |
| Accepts WhatsApp Marketing | — | Empty; minshop does not collect it. |
| Default Address Company / Address1 / Address2 / City / Province Code / Country Code / Zip / Phone | `customers.*` | Straight map. |
| Phone | `customers.phone` | Same value as the address phone — Shopify has one customer phone, so both columns carry it and the importer keeps the non-empty one. |
| Total Spent | sum of `orders.amount_total_cents - refunded_cents` for paid orders on that email | Major units. Export-only: Shopify ignores it on import, but filling it keeps the file a faithful backup. |
| Total Orders | count of paid orders on that email | Export-only, same reasoning. |
| Note / Tags | `customers.note` / `tags` | Formula-guarded (a merchant can paste anything here). |
| Tax Exempt | — | Empty; minshop has no tax-exempt flag. |

Customers who exist only as order emails are **not** in this file — there is no
customer row to export. The report says how many there are
(`order.missing-customer` is the per-order view); their purchases still travel
in `orders.jsonl`, and Shopify creates them from the order.

## redirects.csv — 2 columns

| Column | Source | Notes |
| --- | --- | --- |
| Redirect from | `url_aliases.old_url` | Path only (relative). Shopify redirects apply per domain, and the docs specify a relative source for the primary domain. |
| Redirect to | `url_aliases.new_url` | Relative for a same-store target, absolute for a cross-domain one. |

Two error findings guard the import: a source equal to its target (a loop), and
a source under a Shopify reserved prefix (`/cart`, `/orders`, `/shop`,
`/services`, `/apps`, `/application`, `/carts`) — those paths are owned by the
platform and cannot be redirected.

`url_aliases` is filled as the shop lives, from slug changes on products,
categories and pages, so a store exported years later still carries the URLs it
retired in year one.

## orders.jsonl — intermediate, `orderCreate` (not run by the CLI yet)

One JSON object per line, in **minor units**, with the source data and the API
mapping notes side by side. This is the complete record of every order, but
**the CLI does not create them**: its orders phase refuses to run, because the
payload it used to build does not exist in the Admin API version it targets
([shopify-migration.md](shopify-migration.md) → "Historical orders"). The table
below is the mapping the export was designed around. It has **not** been
checked against that version — `OrderCreateOrderInput` has `currency`,
`shippingLines`, `taxLines`, and line items with `priceSet`, but no total-price
fields — so it is a starting point for whoever rebuilds the phase, not a
verified one:

| JSON field | maps to |
| --- | --- |
| `email` | `order.email` (guest order when null) |
| `currency` | `order.currency` (shop money) |
| `amount_total_cents`, `tax_cents`, `discount_cents`, `shipping_cents` | `order.*PriceSet` (divided by the currency scale at send time) |
| `items[]` (`name`, `sku`, `quantity`, `price_cents`) | `order.lineItems[]` with `sku` as the variant's SKU key |
| `refunds[]` | refund history, recorded rather than re-issued — no money moves |
| `ship_address` | `order.shippingAddress` (child JSON is parsed on export) |
| `fulfillment_status`, tracking fields | `order.fulfillmentStatus` / fulfillment records |
| `api_migration` | documentation only: target is `shopify-admin-graphql`, mutation `orderCreate`, and the note that the order is meant to be created paid with no transaction and no fulfillment |

Orders are meant to be created rather than replayed: nothing re-charges a card,
moves inventory, or emails the customer. Until the phase is rebuilt and checked
on a development store, recreate orders by hand from this file.

## collections.json, pages.json, metafields.json, discounts.json, media-manifest.json

| File | Source | Target mutation |
| --- | --- | --- |
| `collections.json` | `categories` + product↔category links | One `collectionCreate` per collection, sent together with its products as explicit selections, so a collection and its membership land in one write. If one of its products is not on the store yet, nothing is created and the whole collection is retried by the next run. Then `publishablePublish` to the Online Store, read back through `publishedOnPublication`: a new collection is unpublished by default, and it counts as migrated only once it reads as published. Nesting is **not** created: `parent_id` is carried for reference and the hierarchy is set by hand (the CSV cannot express a parent either). |
| `pages.json` | `pages` (published only) | One `pageCreate` per page. `body_markdown` is rendered by the **same** `renderMarkdown()` the storefront serves — `html: false`, so no script can reach a migrated page — and image URLs become absolute through `IMAGE_BASE_URL`. |
| `metafields.json` | `product_metafields`, plus the product-page content (`minshop.short_description`, `minshop.specs`, `minshop.design_story`) | `metafieldsSet`, one metafield per call. Only **product** metafields are migrated: one on any other resource (variant, category, page, customer) cannot be addressed from the export, so the CLI prints a warning for each and it is set by hand. The definition for each namespace+key must exist on the target store first: the CLI does not create definitions, and a set against a missing one is recorded as `ERROR` and retried by the next run. A `value_json` that does not parse is carried as a raw string rather than dropped. |
| `discounts.json` | orders with `discount_cents > 0` | Nothing to mutate: code definitions live outside minshop. The applied-amount history is the record. |
| `media-manifest.json` | images referenced by products | Reference only: every R2 key with its public URL and dimensions, so an operator can confirm which objects must stay online until Shopify has copied them. |

## Limits enforced by the readiness check

| Limit | Value | Source |
| --- | --- | --- |
| Variants per product | 2 000 | Shopify |
| Variant options per product | 3 | Shopify (minshop uses 1) |
| Tags per product | 250 | Shopify |
| Image alt text | 512 chars | Shopify |
| SEO title / description | 70 / 320 chars | SEO convention, clipped on export |
| URL redirects | 100 000 (non-Plus), 20 000 000 (Plus) | Shopify |

All of them live in `SHOPIFY_LIMITS` (`src/features/shopify/types.ts`); the
checker reads that object rather than repeating numbers.
