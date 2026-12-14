# Shopify migration checklist

A runbook for moving a minshop store to Shopify. Work top to bottom; each step
says how you know it is done.

Companion documents: [shopify-migration.md](shopify-migration.md) (how the
feature works) and [shopify-data-mapping.md](shopify-data-mapping.md) (every
field and where it comes from).

---

## 0. Decide the shape of the move

- [ ] **One-way or trial?** A store can be exported without stopping: migration
      `0040` only adds nullable columns and new tables, and nothing in the
      storefront reads them. Export early to rehearse.
- [ ] **Freeze window.** Selling during the import is fine for products and
      customers. Orders taken *after* the export will only exist in minshop, and
      the CLI does not migrate orders at all (step 5), so every order is carried
      over by hand either way: record the export timestamp, or close the store
      for the window.
- [ ] **Payment processor.** Shopify Payments or a new Stripe account. The old
      processor's charges do not move.

## 1. Pre-flight in minshop

Admin → **Shopify Migration**.

- [ ] **Score and grade.** Aim for `excellent`. `good` (info-only) is normally
      fine to proceed on; `risky` means warnings you have read and accepted.
- [ ] **Zero `error` findings.** These are things Shopify rejects or truncates:
      - [ ] duplicate or invalid URL handles
      - [ ] empty product titles
      - [ ] invalid (negative / non-numeric) prices
      - [ ] products over 2 000 variants or 250 tags
      - [ ] duplicate SKUs
      - [ ] invalid or duplicate customer emails
      - [ ] orders whose line items + shipping − discount + tax do not equal the
            stored total, or that are refunded for more than their total
      - [ ] redirect loops, and redirect sources on a Shopify-reserved path
            (`/cart`, `/orders`, `/shop`, `/services`, `/apps`, `/application`,
            `/carts`)
- [ ] **Warnings reviewed** (each is an accepted trade-off or a fix):
      - [ ] products with no image
      - [ ] variants that have stock but no SKU — **these cannot be inventoried
            on Shopify**, because inventory matches on SKU
      - [ ] products that have variants but no variant-group label (the option
            would import with a meaningless name)
      - [ ] image alt text over 512 characters
      - [ ] unsupported order currency codes
      - [ ] invalid ISO country codes on shipping addresses
- [ ] **Info items decided:**
      - [ ] checkbox add-ons with no variant equivalent — drop, fold into a
            variant option, or keep as a metafield
      - [ ] shippable products with no weight — needed for carrier rates
      - [ ] metafields, each of which needs a definition created on the target
            store before its value can be set
      - [ ] orders with no customer email (guest orders)
- [ ] **Images reachable.** `products.csv` carries absolute image URLs, built
      from `IMAGE_BASE_URL` when set, else from the store's canonical origin
      plus `/images/`. Either way Shopify has to be able to fetch that host:
      confirm it is public (not `localhost`, not behind Cloudflare Access) and
      that `CANONICAL_ORIGIN` points at the real domain, then re-export.

## 2. Export

- [ ] Click **Export migration package (ZIP)**. The link is signed and expires
      in **15 minutes** — download immediately.
- [ ] Unzip somewhere private. The package contains customer and order data.
- [ ] Read `migration-report.json` and `manifest.json`; confirm the counts match
      what the Migration Center showed.
- [ ] Check `README.md` in the package for the import order.
- [ ] **Verify the archive** if you will archive it:
      `shasum -a 256 export.zip` must equal the `zip_sha256` in Export history.

> Exports older than **30 days** are deleted from R2 by the worker's scheduled
> sweep (the audit row stays). Re-export rather than relying on an old link.

## 3. Inventory the package

- [ ] `products.csv` — one file, 61 columns, official header
- [ ] `customers.csv` — 20 columns, official header
- [ ] `inventory.csv` — 5 columns, official header
- [ ] `redirects.csv` — 2 columns, official header
- [ ] `orders.jsonl` — one JSON line per order
- [ ] `collections.json`, `pages.json`, `metafields.json`, `discounts.json`,
      `reviews.json`, `blogs.json`, `media-manifest.json`
- [ ] Optional: rehearse the CLI's own flow against its built-in mock. It needs
      no store, token, or network, and it shows only that the CLI runs — not
      that Shopify accepts the requests:

      ```sh
      node --experimental-strip-types tools/shopify-migrate/index.ts \
        --dir ./migration-package --mock
      ```

## 4. Import into Shopify, in this order

Skipping ahead is the most common failure: inventory rows for SKUs that do not
exist yet are accepted and silently ignored.

- [ ] **Products** — admin → Products → Import → `products.csv`.
      Confirm the preview shows the expected number of products, then import.
      Expect image downloads to continue after the import reports success.
- [ ] **Customers** — admin → Customers → Import → `customers.csv`.
- [ ] **Inventory** — admin → Inventory → Import → `inventory.csv`, choosing
      the location named in the export.
- [ ] **URL redirects** — admin → Content → URL redirects → Import →
      `redirects.csv`. This is the normal path; **do not also run
      `--phase redirects`** (below), or every URL is created twice.

## 5. API migration (CLI)

```sh
export SHOPIFY_STORE_DOMAIN=your-store.myshopify.com
export SHOPIFY_ADMIN_TOKEN=shpat_…   # scopes below
```

The custom app's token needs, beyond the product and customer scopes:
`write_customers` (marketing consent) and `read_publications` +
`write_publications` (publishing collections to the Online Store).

The CLI's requests were checked against the Admin API reference, **not against
a real store**. Run 5.1 and 5.2 on a development store before the real one.

- [ ] **5.1.** `--dry-run`, and read every request it prints. A dry run sends
      nothing and records nothing, so the real run after it migrates all of it.
- [ ] **5.2.** `--phase collections` (after products), then `customers`, then
      `pages`, then `metafields`.
      - `customers` records the marketing consent through
        `customerEmailMarketingConsentUpdate` and
        `customerSmsMarketingConsentUpdate` — Shopify's customer CSV cannot set
        consent after import, so this phase *complements* the CSV rather than
        replacing it. Run it after step 4.
      - `collections` creates each collection with its products and **publishes
        it to the Online Store**; a collection counts as done only once it reads
        back as published. If the phase stops with "cannot tell which
        publication is the Online Store", the line lists them: re-run with
        `--publication <gid>` for the Online Store.
      - `redirects` is the ALTERNATIVE to importing `redirects.csv`: it creates
        the same rows through the API, for stores over Shopify's 100 000
        redirect-import limit. Run it only if you skipped the CSV.
      - `orders` does not run: it prints why, creates nothing, and makes the run
        exit non-zero. Rebuild historical orders by hand from `orders.jsonl`
        ([shopify-migration.md](shopify-migration.md) → "Historical orders").
- [ ] Watch the checkpoint file `<dir>/.shopify-migration-checkpoint.json`
      grow; it is written after every request that landed, so if a run dies —
      a crash, a dropped connection — re-run the same phase and it resumes
      instead of duplicating.
- [ ] **Read the exit status, not just the log.** `0` means every phase ended
      with nothing failed and nothing pending. Each summary line reads
      `N total (A applied, F failed, P pending, S skipped)`:
      - `failed` — Shopify refused the write. The reason is in the checkpoint
        as `ERROR: …`.
      - `pending` — not sent, so not migrated: a product or customer is not
        imported yet, or the store holds fewer products than `products.csv`
        has rows.

      Fix the cause and re-run the phase: only those items are sent again.
- [ ] Run each phase once more: every summary line must read
      `0 applied, 0 failed, 0 pending`, and the run must exit `0`.
- [ ] **Collections are created flat.** Nest them by hand in the Shopify admin
      (`collections.json` carries `parent_id`).
- [ ] **Ran an older version of this CLI against the store before?** Its
      checkpoint is refused: that version could record a failed write as done.
      Move the file aside, look on the store for the pages, redirects, and
      collections that run created, then run again.

## 6. Verify on Shopify

- [ ] **Counts** — products, variants, and customers match `manifest.json`.
      Orders match only if they were rebuilt by hand.
- [ ] **Spot-check ten products**: title, description formatting, price,
      compare-at price, cost, weight, tags, SEO title/description.
- [ ] **Images** — every product shows its gallery, first image first; no broken
      placeholders.
- [ ] **Variants** — a multi-variant product shows the right option values and
      per-variant prices.
- [ ] **Inventory** — a low-stock variant shows the same quantity as minshop.
- [ ] **Collections** — every category exists and contains all of its products
      (none is half-filled), **and is visible on the storefront**: a collection
      that exists only in the admin was not published. Nesting is whatever was
      set by hand in step 5.
- [ ] **Customer consent** — a customer who had opted in shows as *subscribed*
      to email marketing in the Shopify admin (and to SMS, where they opted in).
- [ ] **Redirects** — a retired URL from `redirects.csv` 301s to the right page.
- [ ] **Orders** — if they were rebuilt: one is paid, with correct totals and
      line items, refund history present, and **no** new confirmation email sent.
- [ ] **Pages** — `/pages/<slug>` content renders, with no raw HTML leaking
      through and images loading from the new CDN.
- [ ] **Metafields** — a definition exists for each namespace+key and the value
      is set.
- [ ] **Customer access** — a test customer can reset their password / receive a
      login link.

## 7. Cut over

- [ ] Point DNS / the domain at Shopify.
- [ ] Re-run the readiness check one last time and export **one final time**
      immediately before the switch, to capture anything that changed — or
      close the store first.
- [ ] Keep the R2 bucket and the old Worker online until every image is
      confirmed copied to the Shopify CDN (see `media-manifest.json`). Shopify
      downloads images at import time; until that finishes, `products.csv` URLs
      are the only pointer to the originals.
- [ ] Keep the exported ZIP (and its SHA-256) for the records period.

## Common failures

| Symptom | Cause | Fix |
| --- | --- | --- |
| Shopify import reports success but inventory is zero | inventory imported before products, or rows had no SKU | re-run `inventory.csv` after products exist; add SKUs and re-export |
| Images show as broken after import | the image host in the CSV is not publicly reachable — `CANONICAL_ORIGIN` points at the wrong host, the origin is behind Access, or a CDN base was set that does not serve media keys at its root | fix the origin (or `IMAGE_BASE_URL`), re-export, re-import |
| Customer import skips rows | duplicate or invalid email | fix per the `customer.duplicate-email` finding |
| Redirect import rejects a row | source is a Shopify reserved path, or a loop | the readiness check lists both as errors |
| CLI says `customer … not on Shopify yet` | customers phase ran before `customers.csv` was imported | import customers first, then re-run the phase (it is resumable) |
| The run exits non-zero with `N phase(s) are NOT complete` | some items failed (Shopify refused them: `ERROR: <reason>` in the checkpoint) or are pending (not sent: a product or customer is not imported yet, or the store holds fewer products than `products.csv` has rows) | read the phase's summary line for which; fix the cause — often a missing metafield definition, or a CSV not imported yet — and re-run the phase: only those items are sent again |
| `collection …: product(s) not on Shopify yet` | a product of that collection has not been imported | import `products.csv`, then re-run `collections`; the collection was not created half-filled |
| `collections: cannot tell which publication is the Online Store` | the store has several publications and none is unambiguously the Online Store | the line lists them: re-run `collections` with `--publication <gid>` for the Online Store. Nothing was created |
| `collection "…": not published: …` | the collection was created but `publishablePublish` was refused — often the token lacks `write_publications` | give the custom app the scope and re-run `collections`: the existing collection is published, not created again |
| A collection is in the admin but not on the storefront | it was created but not published (new collections are unpublished by default) | re-run `collections` — it publishes what is not yet published — and check `write_publications` |
| `This checkpoint file was written by an older version of the migration CLI` | the old CLI could record a failed write as done, so its file is not trusted | move the file aside, look on the store for the pages, redirects and collections that run created, then run again |
| The run stops with `Shopify served Admin API version …` | the pinned version has been retired and Shopify fell forward to another | update the CLI: re-verify every request against the new version before running again |
| The run stops mid-phase (`could not reach …`, `Shopify API 5xx`, a GraphQL error) | a request failed instead of being answered | nothing is lost: re-run the same phase and it resumes from the last write |
| The run exits non-zero with `1 phase(s) could not run: orders` | the orders phase does not run (it creates nothing) | expected: rebuild historical orders by hand from `orders.jsonl` |
| CLI re-creates everything on a re-run | checkpoint file was deleted or the run used a different `--dir` | keep the checkpoint with the package |
| Download link returns 404 | token expired (15 min) | export again — the audit row proves the earlier export happened |

## What will still be missing afterwards

Card data and processor tokens, discount **code definitions**, product reviews,
blog articles, customer passwords, the theme, historical orders, and the nesting
of collections. See
[shopify-migration.md](shopify-migration.md) → "What cannot be fully migrated"
for each one's replacement plan.
