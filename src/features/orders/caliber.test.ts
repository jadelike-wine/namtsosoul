import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { PAID_REAL_ORDER, SAME_CURRENCY_ORDER, paidRealOrderSql } from './caliber';

describe('paidRealOrderSql', () => {
  it('pins the exact predicate, qualified and unqualified', () => {
    expect(PAID_REAL_ORDER).toBe(
      "(status = 'paid' AND (payment_method IS NULL OR payment_method != 'demo'))",
    );
    expect(paidRealOrderSql('o')).toBe(
      "(o.status = 'paid' AND (o.payment_method IS NULL OR o.payment_method != 'demo'))",
    );
  });

  it('counts only paid, non-demo rows in aggregate and joined forms', () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(
      `CREATE TABLE orders (id INTEGER PRIMARY KEY, status TEXT, payment_method TEXT,
                            amount_total_cents INTEGER, refunded_cents INTEGER);
       INSERT INTO orders VALUES
         (1, 'paid',    'stripe', 10000, 1000),
         (2, 'paid',    NULL,      5000,    0),
         (3, 'paid',    'demo',    9999,    0),
         (4, 'pending', 'stripe',  7777,    0),
         (5, 'failed',  'paypal',  6666,    0);`,
    );
    const agg = sqlite
      .prepare(
        `SELECT SUM(CASE WHEN ${PAID_REAL_ORDER} THEN 1 ELSE 0 END) AS n,
                SUM(CASE WHEN ${PAID_REAL_ORDER}
                         THEN amount_total_cents - refunded_cents ELSE 0 END) AS net
           FROM orders`,
      )
      .get() as { n: number; net: number };
    expect(agg).toEqual({ n: 2, net: 14000 });

    const joined = sqlite
      .prepare(
        `SELECT COUNT(*) AS n FROM orders o WHERE ${paidRealOrderSql('o')}`,
      )
      .get() as { n: number };
    expect(joined.n).toBe(2);
  });

  it('same-currency gate excludes foreign-currency rows, NULL disables it', () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(
      `CREATE TABLE orders (id INTEGER PRIMARY KEY, status TEXT, payment_method TEXT,
                            currency TEXT, amount_total_cents INTEGER, refunded_cents INTEGER);
       INSERT INTO orders VALUES
         (1, 'paid', 'stripe', 'usd', 10000, 0),
         (2, 'paid', 'stripe', 'EUR',  5000, 0),
         (3, 'paid', 'demo',   'usd',  9999, 0);`,
    );
    const sum = (cur: string | null) =>
      sqlite
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN ${PAID_REAL_ORDER} AND ${SAME_CURRENCY_ORDER}
                                    THEN amount_total_cents ELSE 0 END), 0) AS net
             FROM orders`,
        )
        .get(cur, cur) as { net: number };
    expect(sum('usd').net).toBe(10000);
    expect(sum('EUR').net).toBe(5000);
    expect(sum(null).net).toBe(15000);
  });
});
