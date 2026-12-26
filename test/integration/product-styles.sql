INSERT INTO products (public_id, name, slug, description, short_description, price_cents,
  stock, variant_label, requires_shipping, image_key, tags, specs_json, design_story)
VALUES ('prod_sty1efx001', 'Style and size fixture', 'style-size-fixture', 'Shared product story.',
  'Common short description.', 9900, 25, 'Size', 0, 'product-info/bracelet-fit.jpg',
  'Test cotton', '[{"name":"Finish","value":"Matte thread"}]', 'Shared design story.'),
  ('prod_sty1efx002', 'Legacy options fixture', 'legacy-options-fixture', NULL, NULL, 1200,
  0, 'Size', 0, NULL, NULL, NULL, NULL);

WITH options(id, label, price, stock, position, kind, style, description) AS (VALUES
  ('var_1nk0000001', 'Ink Scroll', 2400, 10, 0, 0, 1, 'Ink Scroll short description.'),
  ('var_mtn0000001', 'Mountain Snow', 3500, 10, 1, 0, 1, NULL),
  ('var_0ff0000001', 'Inactive Style', 1900, 10, 2, 0, 1, NULL),
  ('var_s1ze000001', 'XS 5-6 in', 9900, 0, 0, 1, 0, NULL),
  ('var_s1ze000002', 'S 6-7 in', 9900, 0, 1, 1, 0, NULL),
  ('var_s1ze000003', 'M 7-8 in', 9900, 0, 2, 1, 0, NULL),
  ('var_s1ze000004', 'L 8-9 in', 9900, 0, 3, 1, 0, NULL),
  ('var_s1ze000005', 'XL 9-10 in', 9900, 0, 4, 1, 0, NULL),
  ('var_s1ze000006', 'Customize', 9900, 0, 5, 2, 0, NULL))
INSERT INTO product_variants (product_id, public_id, label, price_cents, stock, position, size_kind,
  is_style, active, stock_shared, short_description)
SELECT p.id, o.id, o.label, o.price, o.stock, o.position, o.kind, o.style, o.id <> 'var_0ff0000001',
  1 - o.style, o.description FROM options o JOIN products p ON p.slug = 'style-size-fixture';

INSERT INTO product_variants (product_id, public_id, label, price_cents, stock)
SELECT id, 'var_1egacy0001', 'Medium', 1650, 10 FROM products WHERE slug = 'legacy-options-fixture';

WITH photos(id, image_key, position, alt) AS (VALUES
  ('pimg_sty1ep0001', 'product-info/bracelet-fit.jpg', 0, 'Ink Scroll main photo'),
  ('pimg_sty1ep0002', 'product-info/wrist-measurement.jpg', 1, 'Ink Scroll second photo'),
  ('pimg_sty1ep0003', 'product-info/necklace-lengths.jpg', 2, 'Mountain Snow main photo'))
INSERT INTO product_images (product_id, public_id, image_key, position, alt)
SELECT p.id, photo.id, photo.image_key, photo.position, photo.alt
FROM photos photo JOIN products p ON p.slug = 'style-size-fixture';

INSERT INTO product_style_images (style_id, image_id)
SELECT v.id, i.id FROM product_variants v JOIN product_images i ON i.product_id = v.product_id
WHERE (v.public_id = 'var_1nk0000001' AND i.position < 2)
   OR (v.public_id = 'var_mtn0000001' AND i.position = 2);

INSERT INTO product_faqs (seed_key, name, question, answer_markdown)
VALUES ('style-size-fixture', 'Style fixture', 'Shared size FAQ?', 'Shared size FAQ answer.');
INSERT INTO product_faq_assignments (product_id, faq_id, position)
SELECT p.id, f.id, 0 FROM products p, product_faqs f
WHERE p.slug = 'style-size-fixture' AND f.seed_key = 'style-size-fixture';
