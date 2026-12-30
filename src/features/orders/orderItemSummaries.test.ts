import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { listOrderItemSummaries } from './db';

/** Minimal D1-shaped adapter over node:sqlite for the one query under test. */
function fakeDb(sqlite: DatabaseSync) {
  return {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async all() {
              return { results: sqlite.prepare(sql).all(...(args as never[])) };
            },
          };
        },
      };
    },
  } as never;
}

describe('listOrderItemSummaries', () => {
  it('groups items per order in one query, thumbnail from the product row', async () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(
      `CREATE TABLE products (id INTEGER PRIMARY KEY, image_key TEXT);
       CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id INTEGER,
                                 product_id INTEGER, name TEXT, quantity INTEGER);
       INSERT INTO products VALUES (10, 'media/a.webp'), (11, NULL);
       INSERT INTO order_items VALUES
         (1, 1, 10, 'Bracelet', 2),
         (2, 1, 11, 'Ring', 1),
         (3, 2, NULL, 'Blessing', 1),
         (4, 3, 10, 'Other order', 1);`,
    );
    const byOrder = await listOrderItemSummaries(fakeDb(sqlite), [1, 2, 1]);
    expect(byOrder.get(1)).toEqual([
      { order_id: 1, name: 'Bracelet', quantity: 2, image_key: 'media/a.webp' },
      { order_id: 1, name: 'Ring', quantity: 1, image_key: null },
    ]);
    expect(byOrder.get(2)).toEqual([
      { order_id: 2, name: 'Blessing', quantity: 1, image_key: null },
    ]);
    expect(byOrder.has(3)).toBe(false);
  });

  it('reads nothing for an empty or invalid id list', async () => {
    const sqlite = new DatabaseSync(':memory:');
    expect((await listOrderItemSummaries(fakeDb(sqlite), [])).size).toBe(0);
    expect((await listOrderItemSummaries(fakeDb(sqlite), [0, -1])).size).toBe(0);
  });
});
