# Product Story Blocks

Manage the library at `/admin/story-blocks`. The display switch at the top is off
by default. Enable it explicitly to show assigned stories. Disabling it preserves
all content, images and product assignments. It does not change the existing
store-wide story setting. Create a disabled draft, enter its
name and title, add Markdown and optional Chinese translations, choose an image
through the existing media picker, and enable it when ready. Empty translated
fields fall back individually to English. Cards support up to 24 entries; use
the arrow buttons to reorder them. Save persists all cards in that order.

Select associated products in the story editor. New associations append to each
product's existing list; existing positions are preserved. In each product
editor, the Product Story Blocks section adds, removes and reorders stories.
Click **Save stories** to commit those changes independently of product details.
Disabling a story preserves associations and hides it on all product pages.
Deleting requires confirmation of the current association count. Neither action
deletes media or products. Preview renders submitted content without saving.

The storefront renders assigned enabled stories after the purchase area and
before the store-wide story, using the same component as the admin preview.
Missing images produce a text-only layout; empty cards and unassigned products
produce no empty regions. All Markdown uses the existing HTML-disabled parser.

Migrations 0005 and 0006 add the library, cards, assignments and Markdown media
claims. Foreign keys and D1 atomic batches protect media and association writes.
Media deletion checks both hero references and Markdown claims, including
Chinese content and disabled stories. At most 12 distinct library images may
be referenced by one story, keeping a save inside the D1 query budget.

## Deployment and initialization

These commands mutate production and must only be run with explicit approval.
After reviewing changes and a successful `npm run verify`:

```sh
npm run db:migrate:remote
npm run deploy
node node_modules/wrangler/bin/wrangler.js d1 execute DB --remote --file=scripts/seed-product-story-blocks.sql
```

The optional seed targets only
`sacred-protection-six-syllable-mantra-handwoven-bracelet`. Verify this product
exists before running it. It creates two enabled stories without image keys,
six cards and two ordered assignments. Repeating it creates no duplicates and
does not overwrite edited text, but restores missing seed cards/associations.
Run it as initialization, not as an ongoing content synchronization job.
For disposable local state, replace `--remote` with `--local --persist-to <path>`
and apply migrations to that same path first. No product fields are updated.

## Images awaiting upload

* **Woven with Intention**: close-up hands weaving multicolored cotton cords,
  dark wooden worktable, natural warm light and textured Tibetan-style brass
  fittings. Alt: “Close-up of hands weaving multicolored cotton cords.”
* **Six Syllables, Endless Compassion**: weathered mani stones bearing the
  Six-Syllable Mantra, naturally textured stone and warm sunlight. Alt:
  “Weathered Tibetan mani stones carved with the sacred Six-Syllable Mantra.”

Upload authorized images through each story's media picker. No stock images,
external image URLs or generated images are supplied by the seed.

See [Shopify mapping](product-story-blocks-shopify.md) for future migration.
