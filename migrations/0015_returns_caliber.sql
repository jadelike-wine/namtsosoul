-- Returns caliber (captain's call, 2026-12-30): 7-day no-reason returns and
-- 30-day quality warranty are two separate promises, written separately.
-- Page bodies live in D1 (admin-edited), so this migration rewrites the old
-- "30-day return and exchange" wording in place with targeted replacements.
-- Idempotent: once replaced, the old phrases no longer match. Slugs that do
-- not exist are untouched.

-- Chinese bodies (seeded by 0002_page_translations.sql, possibly admin-edited).
UPDATE pages SET body_markdown_zh =
  replace(
  replace(
  replace(
  replace(
  replace(
  replace(
  replace(
  replace(body_markdown_zh,
    '## 30 天退换货', '## 7 天无理由退货'),
    '收到订单后 30 天内，您可以申请退货或换货。', '签收后 7 天内，您可以无理由申请退货，退货运费由您承担。'),
    '## 有限保修', '## 30 天质量保修'),
    '保修期自交付之日起算，期限以商品页面所示或客服确认的期限为准。', '保修期为签收后 30 天，制造缺陷免费维修或换货。'),
    '请尽快并在 30 天退换期内联系我们', '请尽快联系我们（质量问题在 30 天保修期内免费维修或换货）'),
    '30 天退换货期限', '7 天无理由退货与 30 天质量保修'),
    '30 天退换货', '7 天无理由退货与 30 天质量保修'),
    '30 天退换期', '7 天退货期')
WHERE slug IN ('return-warranty', 'terms-of-service', 'about', 'contact', 'shipping-payment')
  AND body_markdown_zh IS NOT NULL;

-- English bodies (admin-authored in D1; replace the known old-caliber phrases).
UPDATE pages SET body_markdown =
  replace(
  replace(
  replace(
  replace(
  replace(
  replace(body_markdown,
    '30-day return and exchange window', '7-day returns and 30-day quality warranty'),
    '30-day return/exchange window', '7-day returns and 30-day quality warranty'),
    '30-day returns and exchanges', '7-day returns and 30-day quality warranty'),
    '30-day return window', '7-day return window'),
    'within 30 days of delivery, you may return or exchange', 'within 7 days of delivery, you may return'),
    'within 30 days of receipt, you may return or exchange', 'within 7 days of receipt, you may return')
WHERE slug IN ('return-warranty', 'terms-of-service', 'about', 'contact', 'shipping-payment')
  AND body_markdown IS NOT NULL;
