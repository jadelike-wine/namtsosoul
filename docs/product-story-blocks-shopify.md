# Product story blocks: Shopify mapping

This is a proposed mapping, not an exporter. A story block maps to a Shopify
metaobject with fields for the internal name, eyebrow, title, Markdown body,
image reference, image alt, layout, enabled state, and an ordered list of card
metaobjects (title and description). Translate the text fields using Shopify's
translation facilities; retain the English values as the fallback.

Each product's ordered list of references belongs in a product metafield whose
value is a list of story metaobject references. The order in that list comes from
`product_story_block_assignments.position`, not from the story itself. Resolve
the media library key to the uploaded Shopify file before assigning an image;
an empty key remains an empty image reference. Disabled stories must be omitted
from storefront output while retaining their associations for re-enablement.

This mapping requires implementation and verification against Shopify's
current APIs before any migration. The SQL seed is separate from the schema
migration so it is never applied implicitly.
