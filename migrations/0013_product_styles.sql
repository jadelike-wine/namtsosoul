-- A Style is the priced inventory unit. Existing option rows keep their IDs
-- and become size choices only on products where the merchant adds Styles.
ALTER TABLE product_variants ADD COLUMN is_style INTEGER NOT NULL DEFAULT 0 CHECK (is_style IN (0, 1));
ALTER TABLE product_variants ADD COLUMN short_description TEXT;
CREATE INDEX idx_product_variants_dimension ON product_variants(product_id, is_style, active, position);
CREATE UNIQUE INDEX idx_product_style_label ON product_variants(product_id, label COLLATE NOCASE) WHERE is_style = 1;

CREATE TABLE product_style_images (
  style_id INTEGER NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  image_id INTEGER NOT NULL REFERENCES product_images(id) ON DELETE CASCADE,
  PRIMARY KEY (style_id, image_id)
);
CREATE INDEX idx_product_style_images_image ON product_style_images(image_id);

-- variant_id still identifies the stock row. Keep the selected size ID
-- beside it even if the merchant later removes that size from the catalog.
ALTER TABLE order_items ADD COLUMN size_variant_id INTEGER;
