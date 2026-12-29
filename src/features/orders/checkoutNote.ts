export const MAX_ORDER_NOTE_LENGTH = 500;

/**
 * The ORDER-level note (checkout_notes, migration 0043): instructions for the
 * whole order — delivery requests, a gift card message, etc.
 *
 * It is always OPTIONAL and it is NOT a place to supply a custom measurement.
 * A custom-size line carries its own wrist size (its own field, validated),
 * and a line without one is refused outright rather than sold as an ordinary
 * item or patched up with free text. Keeping the two apart means a note can
 * never be mistaken for the measurement a bracelet is made to.
 *
 * Null means invalid (not text, or too long); '' means no note.
 */
export function parseOrderNote(raw: unknown): string | null {
  if (raw != null && typeof raw !== 'string') return null;
  const note = (raw ?? '').trim();
  return note.length > MAX_ORDER_NOTE_LENGTH ? null : note;
}

export async function saveCheckoutNote(db: D1Database, publicId: string, note: string): Promise<void> {
  if (note) await db.prepare('INSERT INTO checkout_notes (order_public_id, note) VALUES (?, ?)').bind(publicId, note).run();
}

export async function getCheckoutNote(db: D1Database, publicId: string | null): Promise<string | null> {
  if (!publicId) return null;
  const row = await db.prepare('SELECT note FROM checkout_notes WHERE order_public_id = ?').bind(publicId).first<{ note: string }>();
  return row?.note ?? null;
}

/** Notes for a page of orders in one query (account order list), keyed by public id. */
export async function getCheckoutNotes(
  db: D1Database,
  publicIds: readonly (string | null)[],
): Promise<Map<string, string>> {
  const ids = [...new Set(publicIds.filter((id): id is string => !!id))];
  if (!ids.length) return new Map();
  const { results } = await db
    .prepare(
      `SELECT order_public_id, note FROM checkout_notes WHERE order_public_id IN (${ids.map(() => '?').join(', ')})`,
    )
    .bind(...ids)
    .all<{ order_public_id: string; note: string }>();
  return new Map((results ?? []).map((row) => [row.order_public_id, row.note]));
}

/**
 * Which of a page of orders carry a buyer note at either level — the
 * order-level checkout note or any line note (gift messages live in both).
 * The admin order list badges these so a gift/custom order is visible
 * without opening every detail page (audit ㊱). Two bounded queries.
 */
export async function orderPublicIdsWithNotes(
  db: D1Database,
  orders: readonly { id: number; public_id: string | null }[],
): Promise<Set<string>> {
  const noted = new Set((await getCheckoutNotes(db, orders.map((o) => o.public_id))).keys());
  const ids = [...new Set(orders.map((o) => o.id))];
  if (ids.length) {
    const { results } = await db
      .prepare(
        `SELECT DISTINCT o.public_id AS public_id FROM order_items i
         JOIN orders o ON o.id = i.order_id
         WHERE i.order_id IN (${ids.map(() => '?').join(', ')})
           AND i.note IS NOT NULL AND TRIM(i.note) <> '' AND o.public_id IS NOT NULL`,
      )
      .bind(...ids)
      .all<{ public_id: string }>();
    for (const row of results ?? []) noted.add(row.public_id);
  }
  return noted;
}
