# AGENTS.md — working on minshop

A guide for contributors and automated tooling making changes to minshop: a
small, full-Cloudflare ecommerce store (Astro 7 SSR on Workers + D1 + R2 +
Stripe / Lightning). Read this before editing. It's the map, the rules, the
recipes, and the traps.

## The loop

```sh
node --version     # must match .nvmrc (Node 26)
npm run verify     # complete storefront + D1 + MCP green/red gate
```

`npm run verify` is the single signal that a change is sound: it runs unit tests,
full Astro diagnostics, the storefront boundary check, the production build, the
compiled-CSS checks, the clean-room D1 integration, and the MCP
typecheck/deployment dry run. If it's green, the change holds together.
During implementation, run the smallest relevant tests/checks after a coherent
change. Run the complete gate once on the final code before handoff; rerun it
only if subsequent changes could affect the result. Do not separately rerun
checks already covered by a successful gate unless investigating a failure.
For efficient AI iterations, inspect the current diff and relevant files first;
batch independent reads and avoid repeatedly rereading long session logs. Reuse
one isolated local server and state directory for related browser checks, and
capture only the views needed to answer the current visual question. Prefer
readiness probes to fixed startup sleeps. For repeated local D1 assertions,
reuse Local Explorer or a shared test binding instead of starting Wrangler for
each query. Keep test databases isolated and retain the same assertions. Once
the final code is ready, start the full gate once and use its stage timings to
investigate any bottleneck or failure.
On Windows, do not run `nvm use` during unattended work: nvm-windows can open a
UAC prompt even when the requested version is already active. Check
`node --version` first. If a different installed version is needed, prepend its
directory to the current process PATH and verify the version, without changing
the system installation. If it is unavailable, report the blocker.

### Unattended Windows execution and the production database

- Keep execution noninteractive: run commands without a visible window, avoid
  launching or interrupting `.cmd`/`.bat` wrappers for long-running servers,
  and launch Node entry points directly when practical. Track and stop only the
  process tree started for the task. Never wait for a batch prompt. Report any
  unavoidable authentication or permission blocker instead of hiding it.
- Production D1 is the source of truth for the deployed shop. For tasks that
  depend on current catalog data, settings, or schema, inspect the remote DB
  read-only and check migrations against it; do not infer production state from
  a local D1. `npm run dev:remote` binds the deployed D1 and R2, so its admin
  writes affect the live shop. Do not start it without considering that effect.
- Do not manually patch divergent local database files or migration history to
  simulate production. Use an isolated, disposable local database for automated
  fixtures and integration tests; never point those tests at production. Schema
  changes remain additive migrations. Applying a remote migration, deploying,
  and other production mutations require the authorization described below.

Other commands: `npm run dev` (astro dev), `npm run preview` (wrangler dev =
production mode, for testing middleware/auth), `npm run db:migrate` (local D1),
`npm test`.

### Inspecting local data: use Local Explorer, not the CLI

Any local dev server (`npm run dev`, `npm run preview`) serves Cloudflare's
Local Explorer — a UI at `/cdn-cgi/explorer` and a self-describing REST API at
`/cdn-cgi/explorer/api` covering D1, KV, R2, Durable Objects and Workflows.
It reads the same local state the app does, with no setup.

Prefer it over `npx wrangler d1 execute --local` for reads and fixture setup:
that spawns a process each time (~1.2s) where this is an HTTP call (~0.02s) —
roughly 70x, which is the difference between checking state freely and avoiding
it. `GET /cdn-cgi/explorer/api` returns the OpenAPI spec, so the endpoints are
discoverable rather than memorized. The D1 database id is the binding name:

```sh
curl -s localhost:4321/cdn-cgi/explorer/api/d1/database/DB/raw \
  -H 'content-type: application/json' \
  -d '{"sql":"SELECT status, COUNT(*) FROM orders GROUP BY status"}'
```

Local only, and unauthenticated on the dev origin — it is never exposed on a
deployed Worker, but do not bind a dev server to a public interface. Anything
touching `--remote` still goes through wrangler. The API reports itself as
version `0.0.1`, so use it for working loops, not as the basis of a test gate.

## Customizing a cloned shop

### AI product listing: NEW DROPS imagery

When adding a product, choose a clear image showing the complete product as the
gallery's primary image. This is used for the NEW DROPS small image and
thumbnail. If the supplied gallery includes an appropriate worn or lifestyle
photo, attach it to that product and choose **Use for NEW DROPS** in the product
editor's Images section; it becomes the large image. If there is no suitable
photo, leave the choice unset and the large image falls back to the primary.
Select based on the actual images, not filename guesses; do not invent a scene
or change the primary solely to influence the large image. These actions are
available after creating the product, and each saves immediately. Removing the
selected gallery image clears the choice and restores the fallback.

### AI product listing: required product information

Every physical product listing must display all six sections: **Size Guide**,
**Guarantee**, **Shipping & Returns**, **Product Details & Story**, **Specs**,
and **About the Design**. Complete the description, product-specific spec rows,
and design story in the product editor; do not leave them empty. Use confirmed
product facts and actual measurements only. If dimensions or materials are not
known, do not invent them; obtain them or clearly report the missing information.
Bracelet, ring, and necklace pages use the same full, fixed jewelry size guide
with all three sections. Earrings and charms (identified by the Item Type spec
or their category; see `sizeGuideKind`) keep the Size Guide section but show a
category note with the piece's recorded dimensions instead of irrelevant
sizing tables — never invent measurements for the note.
After saving, reload the public product page, open each section, and verify its
content is appropriate for that product and consistent with current store
policies. If a required section is absent, fix its underlying cause rather than
assuming the listing is complete. For digital products, resolve applicability
with the merchant instead of presenting physical shipping or sizing claims.

Use the narrowest customization surface that fits the change:

1. **Admin → Settings** for runtime settings: store identity, time zone,
   storefront toggles, payment rails, email, bot protection, and search. These
   values live in D1 and apply without a deploy.
2. **`src/store.config.ts`** for versioned, build-time settings: currency,
   shipping zones and rates, image dimensions, and template-only features.
   Override only changed keys; never customize `src/config.ts` defaults directly.
3. **`src/design/tokens.css`** for brand colors, fonts, surfaces, and corner
   radii — it owns the `@theme` block. Keep structural styles in
   `src/styles/base.css` and avoid restyling individual components when a shared
   token will do.
4. **`public/favicon.svg`** for the browser icon. Products, categories, images,
   and other catalog content belong in the admin, not source files.
5. **`wrangler.jsonc`** for optional infrastructure bindings such as image
   optimization, semantic search, and email delivery. Keep optional bindings
   disabled unless the corresponding feature is configured.

Provider credentials belong in Admin → Settings, where the secret vault stores
them encrypted. Deployment-only secrets belong in the platform secret store.
Never put real credentials, customer data, payment data, personal paths, or
local environment files in the repository.

Before handing off a customized shop, run `npm run verify` and review
`git diff --check` plus `git status --short`. Add a new numbered migration for
schema changes (the current schema is one squashed `migrations/0001_init.sql`;
new files start at 0002). Never edit a migration that has already run anywhere.

## Architecture in one screen

**Feature folders (vertical slices).** Each owns its data access, types, and
components. Deleting a folder still builds.

```
src/
  config.ts              SCHEMA + DEFAULTS (upstream-owned). getConfig() = source of truth.
  store.config.ts        build-time shop overrides, deep-merged on top
  design/                storefront templates and tokens.css (single design)
  middleware.ts          admin auth gate (fail-closed)
  env.d.ts               Cloudflare.Env binding/secret types
  layouts/               Layout.astro (storefront), AdminLayout.astro
  features/
    products/  db · form · image · ProductForm.astro · sort · search · stock · slug
    orders/    db · number · reservations (atomic checkout stock holds)
    payments/  provider (port) · stripe · opennode · lightning-provider · index (factory)
               lightning/  backend (port) · phoenixd · lnbits · index · rate · pending
    shipping/  calculator (zones + ShippingCalculator port)
    storage/   provider (port) · r2 · index (factory)
    email/     provider (port) · resend · cloudflare · index (factory) · orderConfirmation
    auth/      access (CF Access JWT) · session (admin login cookie) · turnstile · Turnstile.astro
    catalog/   serialize · http  (public API shapes for /api/products)
    cart/ categories/ customers/ media/ pages/
    shopify/   types (official headers) · csv (codec + formula guard) · zip (STORE writer)
               products/customers/redirects/orders (pure mappers) · mapping (whole package)
               checks (readiness + score) — all pure · db (keyset D1 reads) · export (R2/crypto)
  pages/
    index, products/[slug], categories/[slug], pages/[slug], search, cart, checkout
    pay/[publicId] (Lightning invoice page), order/[token] (confirmation)
    admin/ (CRUD UI, login, logout)
    api/ (cart, webhook, admin/*; checkout — form OR JSON {items} → checkout_url;
          products, products/[slug] — public machine-readable catalog)
    images/[...key] (serves R2), sitemap.xml, robots.txt
```

**Ports & adapters (the seams).** Routes depend on interfaces, never on a vendor.
To swap/add a provider, write one adapter file + wire the factory:

| Port | Where | Factory | Adapters |
|---|---|---|---|
| `PaymentProvider` | `payments/provider.ts` | `payments/index.ts` | stripe, opennode, lightning |
| `LightningBackend` | `payments/lightning/backend.ts` | `payments/lightning/index.ts` | phoenixd, lnbits |
| `ShippingCalculator` | `shipping/calculator.ts` | (config-rates) | carrier rates (future) |
| `StorageProvider` | `storage/provider.ts` | `storage/index.ts` | r2 |
| `EmailProvider` | `email/provider.ts` | `email/index.ts` | resend, cloudflare |
| `SearchProvider` | `search/provider.ts` | `search/index.ts` | fts, vector (Workers AI + Vectorize) |

**Bindings.** Access Cloudflare bindings via `import { env } from 'cloudflare:workers'`
(typed by `Cloudflare.Env` in `env.d.ts`). Never `Astro.locals.runtime.env`
(removed in Astro v6). D1 = `env.DB`, R2 = `env.BUCKET`.

## Invariants — do not break these

1. **Storefront is near-zero client JS.** Server-render everything; progressive
   enhancement only. A little JS is allowed where it earns it (cart drawer,
   /pay polling, Turnstile) — never required for the page to work.
2. **Orders are paid-only.** The `orders` table holds settled orders. In-flight
   Lightning invoices live in `pending_payments` until settled — never write an
   unpaid order.
3. **Config has two layers.** Operational settings live in the D1 settings table
   and are managed through the admin. Data-coupled defaults live in `config.ts`
   and are overridden by clones in `store.config.ts`. Read effective values
   through the existing settings/config helpers. Currency remains build-time
   and store-wide.
4. **Provider-agnostic core.** `checkout.ts` / `webhook.ts` / shipping never
   import a vendor SDK directly — only the ports. Vendor code stays in adapters.
5. **Admin is fail-closed.** In production, if nothing is configured the admin is
   blocked. Don't add an open admin path. Don't make `/admin` a "secret" path
   (security-through-obscurity) — the auth gate is the protection.
6. **Migrations are additive.** `migrations/0001_init.sql` is the current schema
   in one file (the historical 0001–0046 chain was collapsed because the store
   has never been public); new changes are numbered files after it, using
   `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ADD COLUMN`. Never edit a
   migration that has already run anywhere. Numbered migration references in
   older comments (e.g. “migration 0026”) point at the collapsed chain; the
   behavior now lives in `0001_init.sql`.
7. **Money is integer minor units** (cents) end to end; format only at the edge
   via `formatPrice()`. Use `toMajorUnits()` / `minorUnitsPerMajor()` for
   currency math (handles JPY/BHD, not just 2-decimal).
8. **Tests stay pure.** A `*.test.ts` must NOT import `cloudflare:workers` (vitest
   can't load it). Keep DB/env logic out of unit-tested modules — pass `db` and
   secrets as params (see `lightning/rate.ts`, `auth/session.ts`).
9. **Public routes are plural for browsable collections** — `/products/<slug>`,
   `/categories/<slug>` — matching the admin (`/admin/products`), the JSON API
   (`/api/products/<slug>`), and the feature directories. Token-addressed single
   resources stay singular: `/order/<token>`, `/pay/<publicId>`. This store has
   never been public, so retired URLs are deleted rather than redirected; once a
   store IS public, retiring a URL means leaving a 301 stub behind permanently
   (those paths appear in sitemaps, `llms.txt`, and search indexes you don't
   control).

10. **Media is the only owner of stored files.** Products, pages, and the logo
    record USAGE by `image_key`; removing an image from any of them deletes the
    association only. Only `/api/admin/media/:id` deletes an R2 object, and it
    refuses while anything still references the row. Deletion and every
    association write are guarded in a single SQL statement so the two cannot
    race; never re-introduce a check-then-write.
11. **Page bodies are Markdown with `html: false`.** Raw HTML is escaped, not
    parsed, so a page body can never inject script — including from a
    compromised admin session. The storefront and the admin preview call the
    SAME server-side `renderMarkdown()`; do not add a client-side parser.

## Recipes — how to add X

- **A product field:** new migration (`ALTER TABLE products ADD COLUMN …`) →
  update `Product`/`AdminProduct` + queries in `features/products/db.ts` → add to
  `ProductForm.astro` + `parseProductForm` in `features/products/form.ts`.
- **A content page:** nothing to add — merchants create them at `/admin/pages`.
  Published pages appear at `/pages/<slug>`, in the footer, sitemap, and
  `llms.txt` automatically.
- **A page layout preset:** add ONE entry to `PAGE_LAYOUTS` in
  `features/pages/layouts.ts`. The editor dropdown, validation, the storefront,
  and the admin preview all derive from it, and `measure`/`titleAlign` are
  emitted as CSS custom properties, so no stylesheet edit is needed. A preset
  that needs more than those two axes can also target
  `[data-page-layout="<key>"]` in `global.css`. Unknown/removed presets fall
  back to `standard` at render time, so old rows never break.
- **A config setting:** build-time → add to the `SiteConfig` interface AND
  `defaultConfig()` in `config.ts`; read via `getConfig()`; document the override
  in `store.config.example.ts` (per-env overrides can read an env var, see
  `TIME_ZONE`). Runtime (dashboard) → add a `SettingKey` + `StoreSettings` field in
  `features/settings/db.ts` and a form in `/admin/settings`.
- **A payment provider:** implement `PaymentProvider` in a new
  `features/payments/<name>.ts`; add a case to `getPaymentProvider()` in
  `payments/index.ts`; add its key as a `SecretName` in `features/secrets/store.ts`
  (stored encrypted in D1 via the admin vault — provider keys are NOT env vars) and
  a `SecretField` in the settings Payments card.
- **A Lightning backend:** implement `LightningBackend` in
  `features/payments/lightning/<name>.ts`; add a case to `getLightningBackend()`.
- **A shipping zone/rate:** edit `shipping.zones` in `config.ts` default (or
  `store.config.ts`). Pure logic lives in `shipping/calculator.ts` — unit-test it.
- **A migration:** `npx wrangler d1 migrations create minshop-db <name>` → edit →
  `npm run db:migrate` (local) → `npm run db:migrate:remote` (prod, before deploy).
  (The database name in this checkout is `kailashorigin-db`.)
- **An admin page:** `src/pages/admin/<x>.astro` using `AdminLayout` (add a nav
  entry there). Mutations go through `/api/admin/*` (covered by the auth gate).
- **A storefront feature behind a flag:** `config.features.<x>` toggle; gate the
  nav link in `Layout.astro` and the route.
- **Customer auth:** `features/auth/customer.ts` handles signed sessions and
  email delivery. `customerCredentials.ts` manages password hashes and single-use
  registration and recovery codes. Pages live under `pages/account/`. Order
  history uses `listOrdersByEmail` with the customer's verified email.
- **A search backend:** implement `SearchProvider` in `features/search/<name>.ts`;
  add a branch to `getSearchProvider()`. Semantic (`vector`) keeps the index in
  sync via `indexProduct`/`unindexProduct` called from the admin product routes.
- **Leaving for Shopify (or changing the migration export):** the export lives in
  `features/shopify/`, split so that everything deciding *what the bytes are* is
  pure and unit-tested while only `db.ts` (keyset D1 reads) and `export.ts` (R2 +
  crypto) touch the runtime — keep that split, since the CLI and the tests both
  depend on the mappers being importable without `cloudflare:workers`. A new
  export file = a builder in `mapping.ts` + its header constant in `types.ts` +
  a colocated test. Three rules that bite: money is written in **major** units
  (Shopify parses a decimal, not the stored minor units); the official column
  ORDER is load-bearing, so read indices from `PRODUCT_CSV_HEADERS` /
  `CUSTOMER_CSV_HEADERS` rather than listing columns by hand; and the BOM belongs
  inside the header line, never on a line of its own. See
  `docs/shopify-migration.md` for the operator-facing view.

## Gotchas — preflight checklist

These cost afternoons. Most are in the README "Gotchas" section too.

- **Node 26.** Use the version specified in `.nvmrc` for development and verification; follow the unattended Windows instructions above.
- **Bare `<` / `<=` in an Astro `{expression}`** parses as a tag open → a
  misleading "Unable to assign attributes when using <> Fragment shorthand"
  error. Fix: flip operands (`0 >= x`), use `!==`, or compute the boolean in
  frontmatter. (`>` is fine; only `<` bites.)
- **No `main`/`assets` in `wrangler.jsonc`** — the adapter supplies the worker
  entry; setting `main` breaks a clean build.
- **CSRF on POST:** Astro rejects cross-origin form POSTs (403). Browsers send
  `Origin` automatically; `curl` needs `-H "Origin: http://localhost:4321"` +
  `-H "Content-Type: application/x-www-form-urlencoded"`.
- **Admin auth only enforces in production mode.** `astro dev` bypasses the gate
  (so you can't lock yourself out). Test login/middleware with `npm run preview`
  (wrangler dev). On a fresh store the password is set via the `/admin/setup`
  wizard (hashed in D1) — there is no `ADMIN_PASSWORD` env var; until one is set,
  `/admin/setup` is open (bootstrap), then the gate locks.
- **Lightning settlement = re-poll the node.** The webhook is an untrusted nudge;
  authority is `backend.getIncoming()`. Don't trust a webhook to mark paid.
- **Webhooks need `constructEventAsync`** (Stripe) — the sync verifier uses Node
  crypto, absent on Workers. Web Crypto everywhere (see `auth/access.ts`).
- **FTS5 `MATCH` throws on raw input** — sanitize to alphanumeric prefix tokens
  (`features/products/search.ts`).
- **`wrangler d1 export` fails with FTS5 virtual tables** — drop `products_fts`,
  export, then recreate it with the `CREATE VIRTUAL TABLE products_fts` block
  from `migrations/0001_init.sql`, then backfill it:
  `INSERT INTO products_fts(products_fts) VALUES('rebuild')`. The external-content
  table does not repopulate itself on recreate; without rebuild, keyword search
  silently degrades to the LIKE fallback. Reconcile after any restore:
  `SELECT COUNT(*) FROM products_fts` should equal the products row count.
- **The `mcp/` Worker has its OWN `package.json` + `node_modules`.** Never add
  `agents` / `@modelcontextprotocol/sdk` to the ROOT package.json — the Agents SDK
  pulls in workerd/miniflare deps that silently break the storefront's Astro build
  ("require_dist is not a function" in the CF Vite plugin). Install MCP deps in
  `mcp/` only. Build it independently with `npm run mcp:check` (`npm run verify`
  also includes it).

## Conventions

- AI agents may edit and verify locally within the requested scope. Commit,
  push, create a PR, deploy, publish, or run remote migrations only when the
  user authorizes the relevant action. A push to `main` can trigger production
  migration and deployment after CI passes; account for that before pushing.
- Preserve unrelated work. Before committing, inspect the staged diff and run
  `git diff --check` and `git status --short`. Report checks and failures
  accurately; never bypass a required check or claim an unrun check passed.
- Follow the commit size guidance in [CONTRIBUTING.md](CONTRIBUTING.md).
- Comments explain *why*, match surrounding density. No attribution in commits.
- Colocate tests: `foo.ts` + `foo.test.ts`. Test pure logic; integration (D1/R2)
  is verified against `wrangler dev`.
- Don't install npm packages without asking. Don't run deploy/publish commands
  unless explicitly told.
- After non-trivial UI changes, screenshot to verify (see README → Frontend
  Testing). Screenshots to `/tmp`, deleted after.
