import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { persistDisputeEvent, listDisputesForOrder, isTerminalDisputeStatus } from './disputes';
import type { DisputeInput } from '../payments/provider';

// Minimal D1-shaped adapter over node:sqlite — just prepare/bind/first/run/all,
// which is all disputes.ts uses. The schema comes from the real migration so
// the test fails if the SQL and the table drift apart.
function fakeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(
    `CREATE TABLE orders (
       id INTEGER PRIMARY KEY, provider_payment_id TEXT, status TEXT,
       refund_review_reason TEXT, refund_reviewed_at TEXT, refund_reviewed_by TEXT
     );
     INSERT INTO orders VALUES (1, 'pi_1', 'paid', NULL, NULL, NULL);`,
  );
  sqlite.exec(
    readFileSync(new URL('../../../migrations/0014_payment_disputes.sql', import.meta.url), 'utf8'),
  );
  const db = {
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      return {
        bind(...args: unknown[]) {
          return {
            async first<T>() {
              return (stmt.get(...(args as never[])) as T) ?? null;
            },
            async run() {
              stmt.run(...(args as never[]));
              return { success: true };
            },
            async all<T>() {
              return { results: stmt.all(...(args as never[])) as T[] };
            },
          };
        },
      };
    },
  };
  return { sqlite, db: db as unknown as D1Database };
}

const input = (over: Partial<DisputeInput> = {}): DisputeInput => ({
  eventId: 'evt_1',
  eventType: 'charge.dispute.created',
  providerDisputeId: 'dp_1',
  providerPaymentId: 'pi_1',
  providerChargeId: 'ch_1',
  amountCents: 5000,
  currency: 'usd',
  status: 'needs_response',
  reason: 'fraudulent',
  evidenceDueBy: '2027-01-15T00:00:00.000Z',
  ...over,
});

const orderRow = (sqlite: DatabaseSync) =>
  sqlite.prepare('SELECT * FROM orders WHERE id = 1').get() as Record<string, unknown>;

describe('persistDisputeEvent', () => {
  it('records the dispute, resolves the order, and opens the review queue', async () => {
    const { sqlite, db } = fakeDb();
    const { orderId } = await persistDisputeEvent(db, 'stripe', input());
    expect(orderId).toBe(1);
    const rows = await listDisputesForOrder(db, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      provider_dispute_id: 'dp_1',
      amount_cents: 5000,
      status: 'needs_response',
      reason: 'fraudulent',
    });
    expect(orderRow(sqlite)).toMatchObject({
      status: 'paid', // untouched: no automatic state change
      refund_review_reason: 'payment_dispute',
      refund_reviewed_at: null,
    });
  });

  it('upserts lifecycle events into one row and never downgrades a terminal status', async () => {
    const { db } = fakeDb();
    await persistDisputeEvent(db, 'stripe', input());
    await persistDisputeEvent(
      db,
      'stripe',
      input({ eventId: 'evt_2', eventType: 'charge.dispute.closed', status: 'won' }),
    );
    // Late, out-of-order non-terminal redelivery must not resurrect it.
    await persistDisputeEvent(db, 'stripe', input({ eventId: 'evt_3', status: 'under_review' }));
    const rows = await listDisputesForOrder(db, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('won');
  });

  it('a favourable close acknowledges the queue entry; a lost dispute keeps it', async () => {
    const won = fakeDb();
    await persistDisputeEvent(won.db, 'stripe', input());
    await persistDisputeEvent(
      won.db,
      'stripe',
      input({ eventId: 'evt_2', eventType: 'charge.dispute.closed', status: 'won' }),
    );
    expect(orderRow(won.sqlite).refund_reviewed_at).not.toBeNull();
    expect(orderRow(won.sqlite).refund_reviewed_by).toBe('provider');

    const lost = fakeDb();
    await persistDisputeEvent(lost.db, 'stripe', input());
    await persistDisputeEvent(
      lost.db,
      'stripe',
      input({ eventId: 'evt_2', eventType: 'charge.dispute.closed', status: 'lost' }),
    );
    expect(orderRow(lost.sqlite).refund_reviewed_at).toBeNull();
  });

  it('does not clobber a different open review, and keeps unmatched disputes', async () => {
    const { sqlite, db } = fakeDb();
    sqlite.exec(
      `UPDATE orders SET refund_review_reason = 'currency_mismatch' WHERE id = 1`,
    );
    await persistDisputeEvent(db, 'stripe', input());
    expect(orderRow(sqlite).refund_review_reason).toBe('currency_mismatch');
    expect(await listDisputesForOrder(db, 1)).toHaveLength(1);

    const { orderId } = await persistDisputeEvent(
      db,
      'stripe',
      input({ providerDisputeId: 'dp_orphan', providerPaymentId: 'pi_unknown' }),
    );
    expect(orderId).toBeNull();
    const orphan = sqlite
      .prepare(`SELECT order_id FROM payment_disputes WHERE provider_dispute_id = 'dp_orphan'`)
      .get() as { order_id: number | null };
    expect(orphan.order_id).toBeNull();
  });

  it('late under_review after won neither reopens the queue nor overwrites amount', async () => {
    const { sqlite, db } = fakeDb();
    await persistDisputeEvent(db, 'stripe', input());
    await persistDisputeEvent(
      db,
      'stripe',
      input({ eventId: 'evt_2', eventType: 'charge.dispute.closed', status: 'won' }),
    );
    const ackedAt = orderRow(sqlite).refund_reviewed_at;
    expect(ackedAt).not.toBeNull();
    await persistDisputeEvent(
      db,
      'stripe',
      input({ eventId: 'evt_3', status: 'under_review', amountCents: 9999 }),
    );
    const rows = await listDisputesForOrder(db, 1);
    expect(rows[0]).toMatchObject({ status: 'won', amount_cents: 5000 });
    expect(orderRow(sqlite).refund_reviewed_at).toBe(ackedAt);
    expect(orderRow(sqlite).refund_reviewed_by).toBe('provider');
  });

  it('late under_review after lost keeps amount and does not re-queue as new', async () => {
    const { sqlite, db } = fakeDb();
    await persistDisputeEvent(db, 'stripe', input());
    await persistDisputeEvent(
      db,
      'stripe',
      input({ eventId: 'evt_2', eventType: 'charge.dispute.closed', status: 'lost' }),
    );
    // Merchant books the loss and marks reviewed; a late event must not undo it.
    sqlite.exec(
      `UPDATE orders SET refund_reviewed_at = '2027-01-20', refund_reviewed_by = 'admin' WHERE id = 1`,
    );
    await persistDisputeEvent(
      db,
      'stripe',
      input({ eventId: 'evt_3', status: 'under_review', amountCents: 1 }),
    );
    const rows = await listDisputesForOrder(db, 1);
    expect(rows[0]).toMatchObject({ status: 'lost', amount_cents: 5000 });
    expect(orderRow(sqlite)).toMatchObject({
      refund_reviewed_at: '2027-01-20',
      refund_reviewed_by: 'admin',
    });
  });

  it('terminal status set matches Stripe vocabulary', () => {
    expect(isTerminalDisputeStatus('won')).toBe(true);
    expect(isTerminalDisputeStatus('lost')).toBe(true);
    expect(isTerminalDisputeStatus('needs_response')).toBe(false);
    expect(isTerminalDisputeStatus('under_review')).toBe(false);
  });
});
