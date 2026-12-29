import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { isSafeRedirectPath, recordUrlAlias, resolveUrlAlias } from './db';

/** Minimal D1 shim over node:sqlite — prepare/bind/run/first/batch only. */
function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE url_aliases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    resource_kind TEXT NOT NULL,
    resource_id INTEGER,
    old_url TEXT NOT NULL,
    new_url TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (resource_kind, resource_id, old_url)
  )`);
  const wrap = (sql: string, params: unknown[] = []): any => ({
    bind: (...args: unknown[]) => wrap(sql, args),
    run: async () => {
      sqlite.prepare(sql).run(...(params as never[]));
      return { success: true };
    },
    first: async () => sqlite.prepare(sql).get(...(params as never[])) ?? null,
    _exec: () => sqlite.prepare(sql).run(...(params as never[])),
  });
  const db = {
    prepare: (sql: string) => wrap(sql),
    batch: async (stmts: any[]) => {
      for (const stmt of stmts) stmt._exec();
      return stmts.map(() => ({ success: true }));
    },
  } as unknown as D1Database;
  const rows = () =>
    sqlite.prepare('SELECT old_url, new_url FROM url_aliases ORDER BY old_url').all() as {
      old_url: string;
      new_url: string;
    }[];
  return { db, rows, sqlite };
}

const alias = (oldUrl: string, newUrl: string, id = 1) => ({
  resource_kind: 'product',
  resource_id: id,
  old_url: oldUrl,
  new_url: newUrl,
});

describe('recordUrlAlias + resolveUrlAlias', () => {
  it('resolves a simple rename and misses unknown paths', async () => {
    const { db } = fakeD1();
    await recordUrlAlias(db, alias('/products/a', '/products/b'));
    expect(await resolveUrlAlias(db, '/products/a')).toBe('/products/b');
    expect(await resolveUrlAlias(db, '/products/nope')).toBeNull();
    expect(await resolveUrlAlias(db, '/products/a/')).toBe('/products/b');
  });

  it('converges chains: A→B then B→C leaves A→C and B→C', async () => {
    const { db, rows } = fakeD1();
    await recordUrlAlias(db, alias('/products/a', '/products/b'));
    await recordUrlAlias(db, alias('/products/b', '/products/c'));
    expect(rows()).toEqual([
      { old_url: '/products/a', new_url: '/products/c' },
      { old_url: '/products/b', new_url: '/products/c' },
    ]);
    expect(await resolveUrlAlias(db, '/products/a')).toBe('/products/c');
  });

  it('rename-back drops the stale row instead of cycling', async () => {
    const { db, rows } = fakeD1();
    await recordUrlAlias(db, alias('/products/a', '/products/b'));
    await recordUrlAlias(db, alias('/products/b', '/products/a'));
    expect(rows()).toEqual([{ old_url: '/products/b', new_url: '/products/a' }]);
    expect(await resolveUrlAlias(db, '/products/a')).toBeNull();
    expect(await resolveUrlAlias(db, '/products/b')).toBe('/products/a');
  });

  it('a reused slug newest rename replaces the previous owner alias', async () => {
    const { db, rows } = fakeD1();
    await recordUrlAlias(db, alias('/products/a', '/products/b', 1));
    await recordUrlAlias(db, alias('/products/a', '/products/d', 2));
    expect(rows()).toEqual([{ old_url: '/products/a', new_url: '/products/d' }]);
  });

  it('delete target rewrites aliases that pointed at the deleted URL', async () => {
    const { db, rows } = fakeD1();
    await recordUrlAlias(db, alias('/products/a', '/products/b'));
    await recordUrlAlias(db, alias('/products/b', '/products'));
    expect(rows()).toEqual([
      { old_url: '/products/a', new_url: '/products' },
      { old_url: '/products/b', new_url: '/products' },
    ]);
  });

  it('ignores self, empty, and unsafe targets', async () => {
    const { db, rows } = fakeD1();
    await recordUrlAlias(db, alias('/products/a', '/products/a'));
    await recordUrlAlias(db, alias('', '/products/b'));
    await recordUrlAlias(db, alias('/products/a', '//evil.example/x'));
    await recordUrlAlias(db, alias('/products/a', 'https://evil.example/x'));
    expect(rows()).toEqual([]);
  });

  it('hand-edited cycles and external targets resolve to null', async () => {
    const { db, sqlite } = fakeD1();
    sqlite.exec(`INSERT INTO url_aliases (resource_kind, resource_id, old_url, new_url) VALUES
      ('product', 1, '/products/x', '/products/y'),
      ('product', 1, '/products/y', '/products/x'),
      ('page', NULL, '/pages/old', 'https://example.com/new')`);
    expect(await resolveUrlAlias(db, '/products/x')).toBeNull();
    expect(await resolveUrlAlias(db, '/pages/old')).toBeNull();
  });
});

describe('isSafeRedirectPath', () => {
  it('accepts same-site paths, rejects protocol-relative and backslashes', () => {
    expect(isSafeRedirectPath('/products/a')).toBe(true);
    expect(isSafeRedirectPath('/')).toBe(true);
    expect(isSafeRedirectPath('//evil.example')).toBe(false);
    expect(isSafeRedirectPath('/\\evil')).toBe(false);
    expect(isSafeRedirectPath('products/a')).toBe(false);
  });
});
