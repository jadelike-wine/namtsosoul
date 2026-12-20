-- The choice belongs to a gallery row, so removing that row also clears it.
CREATE TABLE IF NOT EXISTS product_new_drops_images (
  product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  image_id INTEGER NOT NULL REFERENCES product_images(id) ON DELETE CASCADE
);
