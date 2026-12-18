-- Rebrand the customer-facing page copy, runtime store name and support email
-- from Namtsosoul / support@enovamotion.com to kailashorigin /
-- service@kailashorigin.com. This is additive data cleanup: migrations
-- 0001–0003 are historical and stay untouched.
--
-- The infrastructure domain (shop.enovamotion.com) and Cloudflare resource
-- names are intentionally not changed here; they are deployment identifiers.

UPDATE pages
SET
  title = CASE
    WHEN instr(title, 'Namtsosoul') > 0 THEN replace(title, 'Namtsosoul', 'kailashorigin')
    ELSE title
  END,
  title_zh = CASE
    WHEN instr(coalesce(title_zh, ''), 'Namtsosoul') > 0 THEN replace(title_zh, 'Namtsosoul', 'kailashorigin')
    ELSE title_zh
  END,
  body_markdown = CASE
    WHEN instr(body_markdown, 'Namtsosoul') > 0 THEN replace(body_markdown, 'Namtsosoul', 'kailashorigin')
    ELSE body_markdown
  END,
  body_markdown_zh = CASE
    WHEN instr(coalesce(body_markdown_zh, ''), 'Namtsosoul') > 0 THEN replace(body_markdown_zh, 'Namtsosoul', 'kailashorigin')
    ELSE body_markdown_zh
  END,
  updated_at = datetime('now')
WHERE instr(title, 'Namtsosoul') > 0
   OR instr(coalesce(title_zh, ''), 'Namtsosoul') > 0
   OR instr(body_markdown, 'Namtsosoul') > 0
   OR instr(coalesce(body_markdown_zh, ''), 'Namtsosoul') > 0;

-- Switch every customer-facing support address in the page bodies. Both the
-- visible link text and the mailto: target carry the address, so replacing the
-- address string covers both.
UPDATE pages
SET
  body_markdown = replace(body_markdown, 'support@enovamotion.com', 'service@kailashorigin.com'),
  body_markdown_zh = CASE
    WHEN body_markdown_zh IS NOT NULL THEN replace(body_markdown_zh, 'support@enovamotion.com', 'service@kailashorigin.com')
    ELSE NULL
  END,
  updated_at = datetime('now')
WHERE instr(body_markdown, 'support@enovamotion.com') > 0
   OR instr(coalesce(body_markdown_zh, ''), 'support@enovamotion.com') > 0;

-- The setup wizard stored the old name as a runtime override in production.
-- Update that override so the storefront, admin, SEO and email all switch
-- together when this migration is applied.
UPDATE settings
SET value = 'kailashorigin', updated_at = datetime('now')
WHERE key = 'store_name' AND value = 'Namtsosoul';
