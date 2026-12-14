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
| **Intermediate formats** | `orders.jsonl`, `collections.json`, `pages.json`, `metafields.json`, `discounts.json`, `reviews.json`, `blogs.json`, `media-manifest.json` | Rewritten through the Admin GraphQL API by `tools/shopify-migrate` — except orders, which the CLI cannot migrate yet (see "Historical orders"). Shopify has no CSV import for these, so a CSV here would be a lie. |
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
through Node's type stripper, and it imports exactly one module from the app
(`features/shopify/csv.ts`, for the CSV parser).

```sh
export SHOPIFY_STORE_DOMAIN=your-store.myshopify.com
# A custom app's Admin API token. Beyond the product and customer scopes, the
# phases need write_customers (marketing consent) and read_publications +
# write_publications (publishing collections to the Online Store).
export SHOPIFY_ADMIN_TOKEN=shpat_…

# 1. Exercise the CLI's own plumbing. No store, no token, no network — and no
#    proof that Shopify accepts the requests (see "What is verified" below).
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --mock

# 2. See every request it would send. Sends nothing and records nothing.
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --dry-run

# 3. Do it, one phase at a time. The first request of a live run checks which
#    API version the store serves; a different version stops the run. The exit
#    status is 0 only if nothing failed and nothing is pending.
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --phase metafields
```

| Flag | Meaning |
| --- | --- |
| `--dir <path>` | Unzipped package. Also where the checkpoint file is written. |
| `--phase <list>` | Any of `products, collections, customers, orders, pages, metafields, redirects`. |
| `--dry-run` | Log every request it would send. Sends nothing, and **records no progress** — the real run after it migrates everything it listed. |
| `--mock` | Answer from built-in responses; no store, no token, no network. Refuses any request that is not one of the reviewed documents. |
| `--log <path>` | Append a machine-readable JSONL log. Credentials are never logged. |
| `--publication <gid>` | The publication (sales channel) collections are published to. Found automatically when unambiguous; see "Collections" below. |
| `--since <iso>` | Accepted, but has no effect: it only filtered the orders phase, which cannot run. |
| `--batch <n>` | Accepted, but unused: no phase batches requests. |

**The API version is pinned.** Every request the CLI sends was read against
the Admin GraphQL reference for **2026-10** (`API_VERSION` in
`tools/shopify-migrate/client.ts`). Shopify does not error on a retired
version: it answers with the oldest one still supported and says so only in a
response header. So the first request of a live run reads that header, and a
run against any other version stops before writing. Moving versions means
changing the constant and re-verifying every document in `operations.ts`.

**The exit status says whether the migration is complete.** It is `0` only when
every requested phase ended with nothing failed and nothing pending. A phase
summary reads `N total (A applied, F failed, P pending, S skipped)`:

- **applied** — written this run.
- **failed** — Shopify refused the write. The reason is in the checkpoint as
  `ERROR: <message>`.
- **pending** — not sent, so not migrated: a product or customer is not on the
  store yet, fewer products are on the store than `products.csv` has rows, or
  the item sits on a resource the CLI cannot address.
- **skipped** — already done, or nothing to do.

A run with anything failed or pending exits `1` and names the phases. Fix the
cause and re-run: only those items are sent again.

**Resumability.** Progress is checkpointed to
`<dir>/.shopify-migration-checkpoint.json`, mapping every source id/handle to
its new Shopify GID, and the file is written after **every request that
landed**. Re-running a phase skips what actually landed, so a run that dies — a
crash, a dropped connection, an exhausted rate limit — resumes from the last
write instead of duplicating. The one case it cannot cover is a run dying
between Shopify committing a write and the file being written: that single
request is sent again on the re-run, and whatever Shopify answers is recorded
as-is (what Shopify answers to a doubled create is not verified here). Keep
that file out of version control; it is not secret, but it is meaningless on
another store.

**A checkpoint from an older CLI is refused.** The previous version of this
CLI recorded `done` without reading `userErrors`, so `done` in a file it wrote
can be a write that failed. Such a file cannot say what still needs migrating,
and the CLI stops before its first request rather than trust it. Move the file
out of the package directory and run again (keep it: it records what that run
created). Before re-running the pages, redirects, and collections phases, look
on the store for what the old run already created — sending a create twice can
duplicate it. Metafields and customer consent are safe to send again.

**Failures are retried, not skipped.** Every mutation's `userErrors` is
checked. A failed item (for example a metafield whose definition does not exist
on the target store yet) is recorded as `ERROR: <message>` — never as done —
the run summary counts it as failed, and the next run sends it again once you
fix the cause.

**Customers' marketing consent goes through its own mutations.** The phase
sends `customerEmailMarketingConsentUpdate` and `customerSmsMarketingConsentUpdate`.
It used to send the consent through `customerUpdate`, whose own page says: "To
set marketing consent, use the `customerEmailMarketingConsentUpdate` or
`customerSmsMarketingConsentUpdate` mutations instead" — so a customer could
read as imported while the subscription was never recorded. Only customers who
opted in are touched. Shopify records the consent as given at send time (the
migration date), because the export does not carry when it was given. A
customer who is not on the store yet counts as pending.

**Collections are created whole, then published.** "The created collection is
unpublished by default": a collection that is only created exists in the admin
and is invisible to customers. So for each collection the CLI:

1. resolves every product handle first — if any is not on the store yet the
   collection is **not created**, and it is recorded as `ERROR: product not
   found: …` for the next run (there is no half-filled collection to come back
   for);
2. creates it together with all of its products in one write;
3. publishes it to the Online Store with `publishablePublish`;
4. reads it back and checks `publishedOnPublication`. Only then is it recorded
   as done.

If publishing fails, the checkpoint keeps the collection as
`CREATED_UNPUBLISHED <gid>` and counts it as failed; the next run publishes
**that** collection instead of creating a second one.

No field of the Admin API identifies the Online Store, and `Publication.name`
is deprecated. So the CLI chooses the publication only when there is nothing to
choose between: the one given with `--publication`, the only publication on the
store, or the only one named "Online Store". In any other case it creates
nothing, lists the publications it can see, and exits `1` — pass
`--publication <gid>` to choose. (It reads the store's first 50 publications; a
store with more than that needs `--publication`.)

Nesting (`parent_id`) is recorded in `collections.json` but not created.

**What is verified, and what is not.** The request documents and their input
shapes were checked against the official reference for 2026-10, and the tests
pin them. That is documentation plus structure: `--mock` and the test suite
show that the CLI sends those documents and handles their answers; they cannot
show that a real store accepts them. In particular, none of this has been run
against a real store: not whether a store accepts these requests, not whether
a customer ends up subscribed, not whether a published collection is visible
on the storefront. Run `--dry-run`, then a single phase such as `metafields`,
against a development store before touching a real one, and check the three
things a store can only tell you itself: a subscribed customer's email
marketing state, a collection on the storefront, and the exit status of a run
where something fails.

## Import order (shopify's documented sequence)

1. **Products** — first, because everything else references them.
2. **Customers.**
3. **Inventory** — after products exist, since it matches on SKU.
4. **URL redirects.**
5. **The API phases** — collections, customer consent, pages, metafields.
   Historical orders are not migrated by the CLI yet (see below).

Reversing 1 and 3 is the most common mistake: inventory rows for SKUs that do
not exist yet are accepted by the importer and then quietly ignored.

## Historical orders

**The CLI does not migrate orders yet.** `orders.jsonl` holds every order with
its line items, totals, discounts, tax, and refund history, and nothing is lost
there — but the CLI's orders phase refuses to run.

Why: the order payload it used to build does not exist in the pinned API
version. `OrderCreateOrderInput` has no `totalShipping`, `totalDiscount`, or
`currencyCode` (it has `currency`, `shippingLines`, `taxLines`, and a line-item
price is `priceSet`), and `OrderCreateOptionsInput` has no
`updateInventoryStrategy` or `sendShippingConfirmation`. Rebuilding that payload
is a redesign with money in it, and it should be written against the current
reference and checked on a development store — not guessed.

What you see: the phase prints the reason, creates nothing, and the run exits
non-zero with "the migration is NOT complete". Every other phase still runs and
is checkpointed, so a run is safe to repeat once orders are handled.

The intended shape, for whoever does that work, is unchanged: orders are
created **already paid, with no transaction and no fulfillment**, so the import
cannot re-charge a card, re-allocate inventory, or email the customer an order
confirmation. Disable Shopify's staff order notifications for the duration of
that import. The migrated order is a *record*, not a payable one; the original
payment transaction is not carried (there is nothing to carry — the charge
belongs to the old processor).

## Product page content (short description, specs, design story)

The product page carries four authored content blocks, and they travel by two
different routes:

| Field | Where it lands | Notes |
| --- | --- | --- |
| Long description | `products.csv` → `Description` column | Unchanged: the original description, converted to escaped HTML exactly as before. Never merged with the other blocks, so no text is written twice. |
| Material tags | `products.csv` → `Tags` column | Verbatim, comma-separated — this IS Shopify's tag format. |
| Short description | `metafields.json` → `minshop.short_description` | Plain text (≤300 chars). |
| Specs | `metafields.json` → `minshop.specs` | The stored JSON array of `{name, value}` rows. |
| Design story | `metafields.json` → `minshop.design_story` | Markdown source. |

The structured blocks cannot ride the official CSV without loss (one
Description column, no spec-list column), so they ride the package's
**metafields.json** instead — the same intermediate file the Migration Center
already uses, applied with the CLI's `metafieldsSet` step. What still needs a
human after import:

1. Create the three metafield definitions on the target store
   (single-line text / JSON / multi-line text).
2. A default Shopify theme does not display these metafields — add a theme
   section or metafield block, or paste the content into the description by
   hand.

An empty field exports NO entry (never an empty metafield), and a product with
none of the three simply exports like an old product did.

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
| Historical orders | The CLI's orders phase cannot run against the pinned API version (see above) | `orders.jsonl` is complete. Recreate orders by hand, or rebuild the phase against the current reference and test it on a development store. |
| Nested collections | `parent_id` is exported, but the CLI creates every collection flat | Nest them in the Shopify admin after the collections phase. |
| Metafields on anything but a product | The export addresses only products, by handle; other resources carry a row id | The CLI prints a warning for each; set them by hand from `metafields.json`. |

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
migrations/0001_init.sql
src/pages/admin/shopify.astro
src/pages/api/admin/shopify/{readiness,export,download,jobs}.ts

tools/shopify-migrate/
  index.ts       entry point: arguments, reading the package, the run loop
  operations.ts  every GraphQL document sent, + structural checks   (pure, tested)
  client.ts      pinned API version, fall-forward check, rate limiting
  checkpoint.ts  what counts as done; a dry run records nothing; an older
                 CLI's file is refused                              (pure, tested)
  phases.ts      products, customers, pages, redirects; orders unavailable
  collections.ts a collection and its members in one write, then published  (pure, tested)
  metafields.ts  product content and stored metafields               (pure, tested)
  mock.ts        the --mock transport: answers reviewed documents only
```

The split is deliberate: everything that decides *what the bytes are* is pure
and unit-tested; only `db.ts` and `export.ts` touch the runtime. The CLI is
split the same way — `index.ts` only wires files and the client into phases
that never touch either — so what a phase sends, and what it records on every
outcome, is tested directly.

Run the suite with `npx vitest run src/features/shopify test/scripts` — or
`npm run verify` for the full gate.
