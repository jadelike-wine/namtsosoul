-- Explicit, repeatable initialization. Existing stories and edits are preserved.
-- Run only after 0005, and only after verifying that the target product exists.
INSERT OR IGNORE INTO product_story_blocks
  (seed_key, name, eyebrow, title, body_markdown, image_alt, layout)
SELECT 'sacred-protection-handweaving', 'Handweaving — Woven with Intention',
  'THE ART OF HANDWEAVING', 'Woven with Intention',
  'Every thread carries a purpose, every knot a quiet intention. Woven with patience and care, these colorful threads come together in a piece that celebrates the beauty of connection and the quiet strength within us.',
  'Close-up of hands weaving multicolored cotton cords.', 'left'
WHERE EXISTS (SELECT 1 FROM products WHERE slug = 'sacred-protection-six-syllable-mantra-handwoven-bracelet');

INSERT OR IGNORE INTO product_story_blocks
  (seed_key, name, eyebrow, title, body_markdown, image_alt, layout)
SELECT 'sacred-protection-mantra', 'Six-Syllable Mantra — Endless Compassion',
  'THE MEANING WITHIN', 'Six Syllables, Endless Compassion',
  '**Om Mani Padme Hum**

Rooted in Tibetan Buddhist tradition, the Six-Syllable Mantra is associated with Avalokiteshvara, the Bodhisattva of Compassion. This piece offers a personal reminder to meet life''s uncertainties with kindness, courage, and a compassionate heart.',
  'Weathered Tibetan mani stones carved with the sacred Six-Syllable Mantra.', 'right'
WHERE EXISTS (SELECT 1 FROM products WHERE slug = 'sacred-protection-six-syllable-mantra-handwoven-bracelet');

INSERT OR IGNORE INTO product_story_block_cards (block_id, position, title, description)
SELECT id, 0, 'Connection', 'Many threads, one harmony.' FROM product_story_blocks WHERE seed_key = 'sacred-protection-handweaving';
INSERT OR IGNORE INTO product_story_block_cards (block_id, position, title, description)
SELECT id, 1, 'Intention', 'Care and patience in every knot.' FROM product_story_blocks WHERE seed_key = 'sacred-protection-handweaving';
INSERT OR IGNORE INTO product_story_block_cards (block_id, position, title, description)
SELECT id, 2, 'Protection', 'A reminder of the strength within.' FROM product_story_blocks WHERE seed_key = 'sacred-protection-handweaving';
INSERT OR IGNORE INTO product_story_block_cards (block_id, position, title, description)
SELECT id, 0, 'Compassion', 'Kindness toward ourselves and others.' FROM product_story_blocks WHERE seed_key = 'sacred-protection-mantra';
INSERT OR IGNORE INTO product_story_block_cards (block_id, position, title, description)
SELECT id, 1, 'Wisdom', 'Clarity in moments of uncertainty.' FROM product_story_blocks WHERE seed_key = 'sacred-protection-mantra';
INSERT OR IGNORE INTO product_story_block_cards (block_id, position, title, description)
SELECT id, 2, 'Inner Peace', 'Finding stillness in everyday life.' FROM product_story_blocks WHERE seed_key = 'sacred-protection-mantra';

INSERT OR IGNORE INTO product_story_block_assignments (product_id, block_id, position)
SELECT p.id, b.id, CASE b.seed_key WHEN 'sacred-protection-handweaving' THEN 0 ELSE 1 END
FROM products p CROSS JOIN product_story_blocks b
WHERE p.slug = 'sacred-protection-six-syllable-mantra-handwoven-bracelet'
  AND b.seed_key IN ('sacred-protection-handweaving', 'sacred-protection-mantra');
