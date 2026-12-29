import { describe, it, expect } from 'vitest';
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

  it('keeps newest/name on the plain whitelisted columns', () => {
    expect(storeOrderByClause('newest', 'desc', 'p')).toBe('created_at DESC, id DESC');
    expect(storeOrderByClause('name', 'asc', 'p')).toBe('name COLLATE NOCASE ASC, id ASC');
    expect(storeOrderByClause('bogus', null, 'p')).toBe('created_at DESC, id DESC');
  });

  it('card price falls back purchasable → active → product row', () => {
    const expr = cardPriceOrderExpr('p');
    expect(expr.startsWith('COALESCE(')).toBe(true);
    expect(expr).toContain('stock_shared');
    expect(expr.trimEnd().endsWith('p.price_cents)')).toBe(true);
  });
});
