-- Reusable product narratives. Ordering belongs to each product assignment.
CREATE TABLE IF NOT EXISTS product_story_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seed_key TEXT UNIQUE,
  name TEXT NOT NULL,
  eyebrow TEXT NOT NULL DEFAULT '',
  eyebrow_zh TEXT,
  title TEXT NOT NULL,
  title_zh TEXT,
  body_markdown TEXT NOT NULL DEFAULT '',
  body_markdown_zh TEXT,
  image_key TEXT REFERENCES media(image_key),
  image_alt TEXT NOT NULL DEFAULT '',
  image_alt_zh TEXT,
  layout TEXT NOT NULL DEFAULT 'left' CHECK (layout IN ('left', 'right', 'full')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS product_story_block_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  block_id INTEGER NOT NULL REFERENCES product_story_blocks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  title TEXT NOT NULL,
  title_zh TEXT,
  description TEXT NOT NULL DEFAULT '',
  description_zh TEXT,
  UNIQUE (block_id, position)
);

CREATE TABLE IF NOT EXISTS product_story_block_assignments (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  block_id INTEGER NOT NULL REFERENCES product_story_blocks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (product_id, block_id)
);
CREATE INDEX IF NOT EXISTS story_assignments_product_order
  ON product_story_block_assignments(product_id, position, block_id);
CREATE INDEX IF NOT EXISTS story_assignments_block
  ON product_story_block_assignments(block_id, product_id);
CREATE INDEX IF NOT EXISTS story_blocks_image ON product_story_blocks(image_key);
