import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { deleteProduct } from './db';

/** Minimal D1 shim over node:sqlite — prepare/bind/run/batch only. */
function fakeD1(withOptionalTables: boolean) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE products (id INTEGER PRIMARY KEY);
    CREATE TABLE product_categories (product_id INTEGER);
    CREATE TABLE product_images (id INTEGER PRIMARY KEY, product_id INTEGER);
    CREATE TABLE product_variants (id INTEGER PRIMARY KEY, product_id INTEGER);
    CREATE TABLE product_extras (id INTEGER PRIMARY KEY, product_id INTEGER);
    CREATE TABLE product_metafields (resource_kind TEXT, resource_id INTEGER);
    CREATE TABLE url_aliases (resource_kind TEXT, resource_id INTEGER, old_url TEXT);
    CREATE TABLE order_items (id INTEGER PRIMARY KEY, product_id INTEGER);
  `);
  if (withOptionalTables) {
    sqlite.exec(`
      CREATE TABLE product_style_images (style_id INTEGER, image_id INTEGER);
      CREATE TABLE product_faq_assignments (faq_id INTEGER, product_id INTEGER);
      CREATE TABLE product_story_block_assignments (block_id INTEGER, product_id INTEGER);
      CREATE TABLE product_new_drops_images (product_id INTEGER);
    `);
  }
  const wrap = (sql: string, params: unknown[] = []): any => ({
    bind: (...args: unknown[]) => wrap(sql, args),
    run: async () => {
      sqlite.prepare(sql).run(...(params as never[]));
      return { success: true };
    },
    _exec: () => sqlite.prepare(sql).run(...(params as never[])),
  });
  const db = {
    prepare: (sql: string) => wrap(sql),
    batch: async (stmts: any[]) => {
      for (const stmt of stmts) stmt._exec();
      return stmts.map(() => ({ success: true }));
    },
  } as unknown as D1Database;
  const count = (table: string) =>
    (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { db, sqlite, count };
}

function seed(sqlite: DatabaseSync, withOptionalTables: boolean) {
  sqlite.exec(`
    INSERT INTO products VALUES (1), (2);
    INSERT INTO product_categories VALUES (1), (2);
    INSERT INTO product_images VALUES (11, 1), (12, 2);
    INSERT INTO product_variants VALUES (21, 1), (22, 2);
    INSERT INTO product_extras VALUES (31, 1), (32, 2);
    INSERT INTO product_metafields VALUES ('product', 1), ('product', 2), ('category', 1);
    INSERT INTO url_aliases VALUES ('product', 1, '/products/old'), ('category', 1, '/categories/old');
    INSERT INTO order_items VALUES (41, 1);
  `);
  if (withOptionalTables) {
    sqlite.exec(`
      INSERT INTO product_style_images VALUES (21, 11), (22, 12);
      INSERT INTO product_faq_assignments VALUES (1, 1), (1, 2);
      INSERT INTO product_story_block_assignments VALUES (1, 1), (1, 2);
      INSERT INTO product_new_drops_images VALUES (1), (2);
    `);
  }
}

describe('deleteProduct', () => {
  it('removes product-owned rows and aliases, keeps order history and other products', async () => {
    const { db, sqlite, count } = fakeD1(true);
    seed(sqlite, true);
    await deleteProduct(db, 1);
    expect(count('products')).toBe(1);
    expect(count('product_categories')).toBe(1);
    expect(count('product_images')).toBe(1);
    expect(count('product_variants')).toBe(1);
    expect(count('product_extras')).toBe(1);
    // category metafield/alias with the same numeric id survive
    expect(count('product_metafields')).toBe(2);
    expect(count('url_aliases')).toBe(1);
    expect(count('product_style_images')).toBe(1);
    expect(count('product_faq_assignments')).toBe(1);
    expect(count('product_story_block_assignments')).toBe(1);
    expect(count('product_new_drops_images')).toBe(1);
    expect(count('order_items')).toBe(1);
  });

  it('still deletes when later-migration assignment tables are absent', async () => {
    const { db, sqlite, count } = fakeD1(false);
    seed(sqlite, false);
    await deleteProduct(db, 1);
    expect(count('products')).toBe(1);
    expect(count('product_variants')).toBe(1);
  });
});
