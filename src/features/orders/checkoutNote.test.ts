import { describe, expect, it } from 'vitest';
import { getCheckoutNotes, orderPublicIdsWithNotes, parseOrderNote } from './checkoutNote';

/**
 * The order note is order-level instructions and nothing else. Custom
 * measurements are validated separately on the line, so a note is never
 * required by any line type and never accepted as a stand-in for a size.
 */
describe('order notes', () => {
  it('is optional: no value means no note', () => {
    expect(parseOrderNote(undefined)).toBe('');
    expect(parseOrderNote(null)).toBe('');
    expect(parseOrderNote('')).toBe('');
    expect(parseOrderNote('   ')).toBe('');
  });

  it('trims its edges and keeps plain text', () => {
    expect(parseOrderNote('  Please leave with the concierge.  ')).toBe('Please leave with the concierge.');
    expect(parseOrderNote('Line one\nLine two')).toBe('Line one\nLine two');
  });

  it('rejects values that are not text or exceed the length limit', () => {
    expect(parseOrderNote({ size: 17 })).toBeNull();
    expect(parseOrderNote(42)).toBeNull();
    expect(parseOrderNote('x'.repeat(501))).toBeNull();
    expect(parseOrderNote('x'.repeat(500))).toHaveLength(500);
  });

  it('does not treat a measurement-looking note as something it is not', () => {
    // It is stored verbatim as an order note; nothing reads it as a size.
    expect(parseOrderNote('17 cm wrist')).toBe('17 cm wrist');
  });

  it('reads a page of notes in one query, keyed by public id', async () => {
    const calls: unknown[][] = [];
    const db = {
      prepare: (sql: string) => ({
        bind: (...args: unknown[]) => {
          calls.push([sql, ...args]);
          return {
            all: async () => ({
              results: [{ order_public_id: 'ord_a', note: 'For Mei' }],
            }),
          };
        },
      }),
    };
    const notes = await getCheckoutNotes(db as never, ['ord_a', null, 'ord_a', 'ord_b']);
    expect(notes.get('ord_a')).toBe('For Mei');
    expect(notes.has('ord_b')).toBe(false);
    // Deduped, nulls dropped: exactly two placeholders bound once.
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(1)).toEqual(['ord_a', 'ord_b']);
    expect(await getCheckoutNotes(db as never, [null])).toEqual(new Map());
    expect(calls).toHaveLength(1);
  });

  it('badges orders noted at either level, in two bounded queries', async () => {
    const sqls: string[] = [];
    const db = {
      prepare: (sql: string) => ({
        bind: () => ({
          all: async () => {
            sqls.push(sql);
            return sql.includes('checkout_notes')
              ? { results: [{ order_public_id: 'ord_a', note: 'For Mei' }] }
              : { results: [{ public_id: 'ord_b' }] };
          },
        }),
      }),
    };
    const noted = await orderPublicIdsWithNotes(db as never, [
      { id: 1, public_id: 'ord_a' },
      { id: 2, public_id: 'ord_b' },
      { id: 3, public_id: 'ord_c' },
    ]);
    expect([...noted].sort()).toEqual(['ord_a', 'ord_b']);
    expect(sqls).toHaveLength(2);
    expect(sqls[1]).toContain('order_items');
  });
});
