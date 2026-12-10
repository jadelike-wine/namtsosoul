# Migrating a minshop store to Shopify

minshop can hand its data to Shopify. This document is the operator's guide:
what gets exported, in which format, how to move each part, and what does not
survive the move.

The feature exists because "can we leave?" is a fair question to ask of an
open-source store. The answer is a package you can inspect before you commit,
not a promise.

## Two kinds of output

Shopify accepts data two different ways, and the export is split along that
seam rather than inventing a single bespoke format:

| Kind | Files | How it lands |
| --- | --- | --- |
| **Official import formats** | `products.csv`, `customers.csv`, `inventory.csv`, `redirects.csv` | Uploaded through Shopify admin → Import. Column names and order match Shopify's own template byte-for-byte. |
| **Intermediate formats** | `orders.jsonl`, `collections.json`, `pages.json`, `metafields.json`, `discounts.json`, `reviews.json`, `blogs.json`, `media-manifest.json` | Rewritten through the Admin GraphQL API by `tools/shopify-migrate`. Shopify has no CSV import for these, so a CSV here would be a lie. |
| **Package metadata** | `manifest.json`, `README.md`, `migration-report.json` | Reference only. |

Every intermediate file says in its own body which mutation rebuilds it and
that it must not be hand-imported, so a file cannot be mistaken for an
official format after it leaves this repo.

## The Migration Center

`/admin/shopify` (admin nav → **Shopify Migration**) is the whole UI:

- **Compatibility score** — 0-100, computed from the live data, not a constant.
  It is the share of individual checks that passed, minus a penalty weighted by
  finding severity.
- **Per-check pass/fail** — fourteen named checks (handles, titles, prices,
  variant counts, variant group labels, tag limits, images, alt text, SKUs,
  customer emails, order amounts, countries, currencies, redirects).
- **Findings**, grouped into three severities:
  - `error` — Shopify would reject or silently truncate this. Blocks a
    migration and the grade becomes **blocked**.
  - `warning` — imports, but something will look wrong. Grade **risky**.
  - `info` — needs a human decision (a checkbox add-on with no variant
    equivalent, a metafield that needs a definition created first).
- **Export migration package (ZIP)** — builds everything, stores it in a
  private R2 key, and returns a signed download link.
- **Export history** — the audit trail: who exported what, when, and whether
  the archive still exists.

Read-only endpoints behind the admin gate:

```sh
GET  /api/admin/shopify/readiness   # the same report as JSON
GET  /api/admin/shopify/jobs        # last 20 exports (id=… for one)
POST /api/admin/shopify/export      # build + store + return the signed URL
GET  /api/admin/shopify/download?token=…
```

## Security model for the export

Customer and order dumps are the most sensitive data a store holds, so the
archive is never on a public URL:

- The ZIP is written to a **private** R2 prefix (`shopify-exports/`). It is
  never served by `/images/*` and the bucket has no `r2.dev` route.
- Download requires an **HMAC-signed, 15-minute token** (`AUTH_SECRET`) *and*
  the admin gate. A leaked link dies quietly after the window and returns 404
  rather than 403, so probing reveals nothing.
- Each export writes an audit row to `shopify_export_jobs` (actor, parts,
  counts, byte size, SHA-256). The SHA-256 lets an operator verify a download
  offline with `shasum -a 256`.
- A scheduled sweep in `src/worker.ts` deletes archives older than **30 days**
  and marks the row `cleaned`. The audit row survives; only the bytes go.
  Deleting first and updating second means a crash retries rather than
  orphaning an object.
- No customer passwords, card data, or provider tokens are in any file —
  minshop stores none of them (magic-link auth, hosted payment pages).

## Running the CLI

The CLI is Node-only and needs **no dependencies**: it is TypeScript run
through Node 22's type stripper, and it imports exactly one module from the app
(`features/shopify/csv.ts`, for the CSV parser).

```sh
export SHOPIFY_STORE_DOMAIN=your-store.myshopify.com
export SHOPIFY_ADMIN_TOKEN=shpat_…      # custom app, Admin API access

# 1. Prove the whole pipeline without touching a store.
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --mock

# 2. See every mutation it would send.
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --dry-run

# 3. Do it, one phase at a time.
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --phase products,collections
```

| Flag | Meaning |
| --- | --- |
| `--dir <path>` | Unzipped package. Also where the checkpoint file is written. |
| `--phase <list>` | Any of `products, collections, customers, orders, pages, metafields, redirects`. |
| `--since <iso>` | Only records newer than this (incremental re-migration). |
| `--dry-run` | Log every mutation, send none. |
| `--mock` | Answer from built-in mock responses; no store, no token, no network. |
| `--batch <n>` | Items per API batch (default 50). |
| `--log <path>` | Append a machine-readable JSONL log. Credentials are never logged. |

**Resumability.** Progress is checkpointed to
`<dir>/.shopify-migration-checkpoint.json`, mapping every source id/handle to
its new Shopify GID. Re-running a phase skips what already landed, so a crash
half-way through 4 000 products resumes instead of duplicating. Keep that file
out of version control; it is not secret, but it is meaningless on another
store.

## Import order (shopify's documented sequence)

1. **Products** — first, because everything else references them.
2. **Customers.**
3. **Inventory** — after products exist, since it matches on SKU.
4. **URL redirects.**
5. **The API phases** — orders, collections, pages, metafields.

Reversing 1 and 3 is the most common mistake: inventory rows for SKUs that do
not exist yet are accepted by the importer and then quietly ignored.

## Historical orders

Orders move through `orderCreate`, not a CSV. They are created **already paid,
with no transaction and no fulfillment**, so the import cannot re-charge a
card, re-allocate inventory, or email the customer an order confirmation.
Disable Shopify's staff order notifications for the duration of the import.

Consequence, stated plainly: the migrated order is a *record*, not a payable
order. Its line items, totals, discounts, tax, and refund history are all
carried; the original payment transaction is not (there is nothing to carry —
the charge belongs to the old processor).

## What cannot be fully migrated

| Data | Why | What to do |
| --- | --- | --- |
| Payment card data, processor tokens | Never stored by minshop (hosted pages) | Connect Shopify Payments or a new Stripe account. |
| Discount **code definitions** | They live in the Stripe dashboard / OpenNode config, not in minshop | Recreate as Shopify discount codes. `discounts.json` records every discount actually taken. |
| Product reviews | minshop stores none | `reviews.json` is honestly empty. |
| Blog articles | minshop has no blog subsystem | `blogs.json` is honestly empty. |
| Checkbox add-ons (extras) | No Shopify variant equivalent | Flagged as `info`; decide per product: drop, fold into a variant option, or keep as a metafield. |
| Customer passwords | magic-link / guest checkout | Customers get a Shopify password-reset email or a fresh magic link. |
| Theme and storefront code | Replaced by a Shopify theme | Rebuild from the exported images and copy. |
| Third- and higher-level variants | minshop's one variant group maps to Option1 only | The readiness check flags extras; multi-option products need manual definition. |

## After the move, the old store still works

The migration is additive on the minshop side too: migration `0040` only adds
nullable columns and new tables. Nothing in the storefront reads them, so a
store can be exported twice a year and keep selling in between. `url_aliases`
records slug changes as they happen, so a later export still knows about the
URLs you retired months ago.

## Where the code lives

```
src/features/shopify/
  types.ts      official headers, limits, status strings
  csv.ts        RFC 4180 codec + formula-injection guard      (pure, tested)
  zip.ts        STORE-method ZIP writer with CRC-32           (pure, tested)
  products.ts   product snapshot → products.csv rows          (pure, tested)
  customers.ts  customer rows → customers.csv                 (pure, tested)
  redirects.ts  url_aliases → redirects.csv, inventory rows   (pure, tested)
  orders.ts     order snapshot → orders.jsonl                 (pure, tested)
  mapping.ts    whole package assembly                        (pure, tested)
  checks.ts     readiness check + score                       (pure, tested)
  db.ts         keyset-paged snapshots from D1                (Workers only)
  export.ts     D1 + R2 + crypto service, expiry sweep        (Workers only)
migrations/0040_shopify_compat.sql
src/pages/admin/shopify.astro
src/pages/api/admin/shopify/{readiness,export,download,jobs}.ts
tools/shopify-migrate/index.ts
```

The split is deliberate: everything that decides *what the bytes are* is pure
and unit-tested; only `db.ts` and `export.ts` touch the runtime.

Run the suite with `npx vitest run src/features/shopify` — or `npm run verify`
for the full gate.
