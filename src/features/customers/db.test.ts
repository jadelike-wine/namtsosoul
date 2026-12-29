import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { hasCustomerAccount } from './db';

/** Minimal D1 shim over node:sqlite — prepare/bind/first only. */
function fakeD1(withAccountsTable: boolean) {
  const sqlite = new DatabaseSync(':memory:');
  if (withAccountsTable) {
    sqlite.exec(`
      CREATE TABLE customer_accounts (email TEXT PRIMARY KEY);
      INSERT INTO customer_accounts VALUES ('member@example.com');
    `);
  }
  const wrap = (sql: string, params: unknown[] = []): any => ({
    bind: (...args: unknown[]) => wrap(sql, args),
    first: async () => sqlite.prepare(sql).get(...(params as never[])) ?? null,
  });
  return { prepare: (sql: string) => wrap(sql) } as unknown as D1Database;
}

describe('hasCustomerAccount', () => {
  it('matches a registered account regardless of order-email casing', async () => {
    await expect(hasCustomerAccount(fakeD1(true), 'Member@Example.com')).resolves.toBe(true);
  });
  it('reports guest checkout when no account exists', async () => {
    await expect(hasCustomerAccount(fakeD1(true), 'guest@example.com')).resolves.toBe(false);
  });
  it('returns null when the accounts table is unavailable', async () => {
    await expect(hasCustomerAccount(fakeD1(false), 'member@example.com')).resolves.toBeNull();
  });
});
