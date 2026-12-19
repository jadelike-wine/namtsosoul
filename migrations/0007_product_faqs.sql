CREATE TABLE IF NOT EXISTS product_faqs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seed_key TEXT UNIQUE,
  name TEXT NOT NULL,
  question TEXT NOT NULL,
  question_zh TEXT NOT NULL DEFAULT '',
  answer_markdown TEXT NOT NULL,
  answer_markdown_zh TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general' CHECK(category IN ('cultural','materials','care','sizing','gifting','general')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS product_faq_assignments (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  faq_id INTEGER NOT NULL REFERENCES product_faqs(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position >= 0),
  PRIMARY KEY(product_id,faq_id)
);
CREATE INDEX IF NOT EXISTS faq_product_order ON product_faq_assignments(product_id,position,faq_id);
CREATE INDEX IF NOT EXISTS faq_products ON product_faq_assignments(faq_id,product_id);
CREATE INDEX IF NOT EXISTS faq_filter ON product_faqs(enabled,category,id);
CREATE INDEX IF NOT EXISTS faq_category ON product_faqs(category,id);
CREATE TABLE IF NOT EXISTS product_faq_media (
  faq_id INTEGER NOT NULL REFERENCES product_faqs(id) ON DELETE CASCADE,
  image_key TEXT NOT NULL REFERENCES media(image_key),
  PRIMARY KEY(faq_id,image_key)
);
CREATE INDEX IF NOT EXISTS faq_media_key ON product_faq_media(image_key);
CREATE TABLE IF NOT EXISTS product_faq_seed_runs (
  seed_key TEXT PRIMARY KEY,
  completed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
