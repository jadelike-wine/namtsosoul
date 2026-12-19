import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const migration = readFileSync('migrations/0005_product_story_blocks.sql', 'utf8');
const seed = readFileSync('scripts/seed-product-story-blocks.sql', 'utf8');
const slug = 'sacred-protection-six-syllable-mantra-handwoven-bracelet';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE products (id INTEGER PRIMARY KEY, slug TEXT);
    CREATE TABLE media (id INTEGER PRIMARY KEY, image_key TEXT UNIQUE);
  `);
  db.exec(migration);
  return db;
}

describe('product story schema and seed', () => {
  it('seeds only the target product and is repeatable', () => {
    const db = database();
    db.prepare('INSERT INTO products VALUES (?, ?)').run(1, slug);
    db.prepare('INSERT INTO products VALUES (?, ?)').run(2, 'other');
    db.exec(seed);
    db.exec(seed);
    expect(db.prepare('SELECT COUNT(*) AS n FROM product_story_blocks').get()?.n).toBe(2);
    expect(db.prepare('SELECT COUNT(*) AS n FROM product_story_block_cards').get()?.n).toBe(6);
    expect(db.prepare('SELECT product_id, position FROM product_story_block_assignments ORDER BY position').all()).toEqual([
      { product_id: 1, position: 0 }, { product_id: 1, position: 1 },
    ]);
    db.close();
  });

  it('does nothing when the target is absent', () => {
    const db = database();
    db.exec(seed);
    expect(db.prepare('SELECT COUNT(*) AS n FROM product_story_blocks').get()?.n).toBe(0);
    db.close();
  });

  it('enforces associations, independent ordering and cascading deletion', () => {
    const db = database();
    db.prepare('INSERT INTO products VALUES (?, ?)').run(1, slug);
    db.prepare('INSERT INTO products VALUES (?, ?)').run(2, 'other');
    db.exec(seed);
    const ids = db.prepare('SELECT id FROM product_story_blocks ORDER BY id').all().map(row => Number(row.id));
    const assign = db.prepare('INSERT INTO product_story_block_assignments VALUES (?, ?, ?)');
    expect(() => assign.run(1, ids[0]!, 4)).toThrow();
    assign.run(2, ids[0]!, 1);
    assign.run(2, ids[1]!, 0);
    expect(db.prepare('SELECT block_id FROM product_story_block_assignments WHERE product_id = 2 ORDER BY position').all().map(row => row.block_id)).toEqual([ids[1], ids[0]]);
    db.prepare('DELETE FROM product_story_blocks WHERE id = ?').run(ids[0]!);
    expect(db.prepare('SELECT COUNT(*) AS n FROM product_story_block_assignments WHERE block_id = ?').get(ids[0]!)?.n).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM product_story_block_cards WHERE block_id = ?').get(ids[0]!)?.n).toBe(0);
    db.close();
  });
});
