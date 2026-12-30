import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { orderByClause, parseStoreSortQuery, STORE_SORTS } from './sort';

describe('products orderByClause', () => {
  it('defaults to created_at DESC (with an id tiebreak) when no params', () => {
    expect(orderByClause(null, null)).toBe('created_at DESC, id DESC');
  });

  it('honors a custom fallback when sort/dir are absent', () => {
    expect(orderByClause(null, null, { col: 'price_cents', dir: 'ASC' })).toBe(
      'price_cents ASC, id ASC',
    );
  });

  it('maps whitelisted params to fixed columns (+ id tiebreak in the same direction)', () => {
    expect(orderByClause('price', 'asc')).toBe('price_cents ASC, id ASC');
    expect(orderByClause('stock', 'desc')).toBe('pool_stock DESC, id DESC');
    expect(orderByClause('sold', 'desc')).toBe('sold DESC, id DESC');
    expect(orderByClause('newest', 'desc')).toBe('created_at DESC, id DESC');
  });

  it('makes "Newest" ascending and descending actually differ', () => {
    expect(orderByClause('newest', 'asc')).not.toBe(orderByClause('newest', 'desc'));
  });

  it('adds COLLATE NOCASE only for name', () => {
    expect(orderByClause('name', 'asc')).toBe('name COLLATE NOCASE ASC, id ASC');
    expect(orderByClause('price', 'asc')).toBe('price_cents ASC, id ASC');
  });

  it('does not double up the tiebreak when sorting by id itself', () => {
    expect(orderByClause('id', 'desc')).toBe('id DESC');
    expect(orderByClause('bogus', 'desc', { col: 'id', dir: 'ASC' })).toBe('id DESC');
  });

  it('ignores unknown / injected sort columns and falls back', () => {
    expect(orderByClause('price_cents; DROP TABLE products;--', 'asc')).toBe(
      'created_at ASC, id ASC',
    );
  });

  it('exposes storefront presets that all resolve to safe clauses', () => {
    for (const s of STORE_SORTS) {
      const clause = orderByClause(s.sort, s.dir);
      expect(clause).toMatch(/^[a-z_]+( COLLATE NOCASE)? (ASC|DESC)(, id (ASC|DESC))?$/);
    }
  });

  it('canonicalizes public sorting and rejects admin-only columns', () => {
    expect(parseStoreSortQuery(null, null)).toEqual({ sort: 'newest', dir: 'desc' });
    expect(parseStoreSortQuery('price', 'ASC')).toEqual({ sort: 'price', dir: 'asc' });
    expect(parseStoreSortQuery('sold', 'asc')).toEqual({ sort: 'newest', dir: 'asc' });
    expect(parseStoreSortQuery('name', 'sideways')).toEqual({ sort: 'name', dir: 'asc' });
  });

  it('bare sort params use the same direction as clicking the field', () => {
    expect(parseStoreSortQuery('price', null)).toEqual({ sort: 'price', dir: 'asc' });
    expect(parseStoreSortQuery('name', null)).toEqual({ sort: 'name', dir: 'asc' });
    expect(parseStoreSortQuery('newest', null)).toEqual({ sort: 'newest', dir: 'desc' });
    expect(parseStoreSortQuery('price', 'desc')).toEqual({ sort: 'price', dir: 'desc' });
  });
});

import { cardPriceOrderExpr, storeOrderByClause } from './sort';

describe('storeOrderByClause', () => {
  it('sorts price by the card-price expression, qualified by alias', () => {
    const clause = storeOrderByClause('price', 'asc', 'p');
    expect(clause).toContain('MIN(v.price_cents)');
    expect(clause).toContain('v.product_id = p.id');
    expect(clause.endsWith(', p.id ASC')).toBe(true);
    expect(storeOrderByClause('price', 'desc', 'products')).toContain(
      'v.product_id = products.id',
    );
  });

  it('keeps explicit name/oldest sorts on the plain whitelisted columns', () => {
    expect(storeOrderByClause('name', 'asc', 'p')).toBe('name COLLATE NOCASE ASC, id ASC');
    expect(storeOrderByClause('newest', 'asc', 'p')).toBe('created_at ASC, id ASC');
  });

  it('sinks sold-out products in the default newest-first listing (audit 408)', () => {
    for (const clause of [
      storeOrderByClause('newest', 'desc', 'p'),
      storeOrderByClause(null, null, 'products'),
      storeOrderByClause('bogus', null, 'p'),
    ]) {
      // Sold-out group last, newest-first within each group.
      expect(clause).toMatch(/END\) ASC, (p|products)\.created_at DESC, (p|products)\.id DESC$/);
      // Shared inventory-pool purchasability, services exempt.
      expect(clause).toContain('product_variants');
      expect(clause).toContain('requires_shipping = 1');
    }
    expect(storeOrderByClause('newest', 'desc', 'p')).toContain('p.requires_shipping');
    // Explicit sorts are untouched by the sink.
    expect(storeOrderByClause('price', 'asc', 'p')).not.toContain('requires_shipping');
    expect(storeOrderByClause('name', 'desc', 'p')).not.toContain('requires_shipping');
  });

  it('orders purchasable and service rows before sold-out in SQL', () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(`CREATE TABLE products (id INTEGER PRIMARY KEY, stock INTEGER,
        requires_shipping INTEGER, created_at TEXT);
      CREATE TABLE product_variants (id INTEGER PRIMARY KEY, product_id INTEGER,
        stock INTEGER, active INTEGER, is_style INTEGER, stock_shared INTEGER);
      INSERT INTO products VALUES
        (1, 5, 1, '2026-01-01'),  -- in stock, oldest
        (2, 0, 1, '2026-01-04'),  -- sold out, newest
        (3, 0, 0, '2026-01-03'),  -- service, no stock, never sinks
        (4, 0, 1, '2026-01-02');  -- product row empty but variant sells
      INSERT INTO product_variants VALUES (1, 4, 2, 1, 0, 0);`);
    const ids = (clause: string) =>
      (sqlite.prepare(`SELECT p.id FROM products p ORDER BY ${clause}`).all() as { id: number }[])
        .map((row) => row.id);
    // Default: purchasable/service newest-first, then sold-out.
    expect(ids(storeOrderByClause(null, null, 'p'))).toEqual([3, 4, 1, 2]);
    // Explicit oldest-first keeps pure chronological order.
    expect(ids(storeOrderByClause('newest', 'asc', 'p'))).toEqual([1, 4, 3, 2]);
    sqlite.close();
  });

  it('card price falls back purchasable → active → product row', () => {
    const expr = cardPriceOrderExpr('p');
    expect(expr.startsWith('COALESCE(')).toBe(true);
    expect(expr).toContain('stock_shared');
    expect(expr.trimEnd().endsWith('p.price_cents)')).toBe(true);
  });
});
