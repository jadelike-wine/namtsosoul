import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { findDuplicateSkus } from './variants';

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

describe('findDuplicateSkus', () => {
  it('finds cross-product and within-product duplicates, case-insensitively', async () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(
      `CREATE TABLE product_variants (id INTEGER PRIMARY KEY, product_id INTEGER, sku TEXT);
       INSERT INTO product_variants VALUES
         (1, 1, 'ABC-1'), (2, 2, ' abc-1 '),
         (3, 1, 'DUP'), (4, 1, 'dup'),
         (5, 1, 'UNIQUE'), (6, 1, NULL), (7, 1, '  '), (8, 2, 'OTHER-DUP'), (9, 3, 'other-dup');`,
    );
    expect(await findDuplicateSkus(fakeDb(sqlite), 1)).toEqual(['abc-1', 'dup']);
    expect(await findDuplicateSkus(fakeDb(sqlite), 99)).toEqual([]);
  });
});
