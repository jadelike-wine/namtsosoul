import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { stockState, LOW_STOCK, visibleStockChanged, poolsLowStock, poolStockExpr } from './stock';

describe('stockState', () => {
  it('is "out" at zero or negative stock', () => {
    expect(stockState(0)).toBe('out');
    expect(stockState(-3)).toBe('out');
  });

  it('is "low" from 1 up to the threshold', () => {
    expect(stockState(1)).toBe('low');
    expect(stockState(LOW_STOCK)).toBe('low');
  });

  it('is "in" above the threshold', () => {
    expect(stockState(LOW_STOCK + 1)).toBe('in');
    expect(stockState(100)).toBe('in');
  });
});

describe('visibleStockChanged', () => {
  it('ignores exact product quantity changes inside one rendered bucket', () => {
    expect(visibleStockChanged(false, 17, 16)).toBe(false);
    expect(visibleStockChanged(false, 4, 3)).toBe(false);
  });

  it('detects product transitions across in, low, and out', () => {
    expect(visibleStockChanged(false, LOW_STOCK + 1, LOW_STOCK)).toBe(true);
    expect(visibleStockChanged(false, 1, 0)).toBe(true);
    expect(visibleStockChanged(false, 0, 1)).toBe(true);
  });

  it('purges a variant only when its sold-out boolean changes', () => {
    expect(visibleStockChanged(true, 3, 2)).toBe(false);
    expect(visibleStockChanged(true, 1, 0)).toBe(true);
    expect(visibleStockChanged(true, 0, 1)).toBe(true);
  });
});

describe('poolsLowStock', () => {
  it('is low when distinct pools total within the threshold', () => {
    expect(poolsLowStock([2, 3])).toBe(true);
    expect(poolsLowStock([LOW_STOCK])).toBe(true);
    expect(poolsLowStock([0, 1])).toBe(true);
  });
  it('is not low when sold out or well stocked', () => {
    expect(poolsLowStock([0, 0])).toBe(false);
    expect(poolsLowStock([])).toBe(false);
    expect(poolsLowStock([3, 3])).toBe(false);
    expect(poolsLowStock([-2, 1])).toBe(true);
  });
});

describe('poolStockExpr', () => {
  // Mirrors summarizeVariants: the admin pool total must agree with what the
  // storefront can sell, for every variant shape.
  function pool(productStock: number, variants: Array<[number, number, number, number]>): number {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(`CREATE TABLE products (id INTEGER PRIMARY KEY, stock INTEGER);
      CREATE TABLE product_variants (id INTEGER PRIMARY KEY, product_id INTEGER,
        stock INTEGER, active INTEGER, is_style INTEGER, stock_shared INTEGER);
      INSERT INTO products VALUES (1, ${productStock});`);
    variants.forEach(([stock, active, isStyle, shared], i) =>
      sqlite.exec(`INSERT INTO product_variants VALUES (${i + 1}, 1, ${stock}, ${active}, ${isStyle}, ${shared});`));
    const row = sqlite
      .prepare(`SELECT ${poolStockExpr('p')} AS pool FROM products p WHERE p.id = 1`)
      .get() as { pool: number };
    sqlite.close();
    return row.pool;
  }

  it('falls back to the product row without purchasable variants', () => {
    expect(pool(7, [])).toBe(7);
    expect(pool(-2, [])).toBe(0);
    // All ordinary variants inactive: product row is the unit again.
    expect(pool(7, [[3, 0, 0, 0]])).toBe(7);
  });

  it('sums active variant pools, ignoring inactive and non-positive rows', () => {
    expect(pool(0, [[3, 1, 0, 0], [4, 1, 0, 0], [9, 0, 0, 0], [-1, 1, 0, 0]])).toBe(7);
    expect(pool(99, [[0, 1, 0, 0]])).toBe(0);
  });

  it('counts the shared pool once', () => {
    expect(pool(6, [[0, 1, 0, 1], [0, 1, 0, 1], [2, 1, 0, 0]])).toBe(8);
    expect(pool(0, [[5, 1, 0, 1]])).toBe(0);
  });

  it('styles are the pool; all-disabled styles stay sold out', () => {
    expect(pool(99, [[2, 1, 1, 0], [50, 1, 0, 0]])).toBe(2);
    expect(pool(99, [[2, 0, 1, 0]])).toBe(0);
  });
});
