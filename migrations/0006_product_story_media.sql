-- Markdown media claims, including translations and disabled stories.
CREATE TABLE IF NOT EXISTS product_story_block_media (
  block_id INTEGER NOT NULL REFERENCES product_story_blocks(id) ON DELETE CASCADE,
  image_key TEXT NOT NULL REFERENCES media(image_key),
  PRIMARY KEY(block_id,image_key)
);
CREATE INDEX IF NOT EXISTS story_media_key ON product_story_block_media(image_key);
