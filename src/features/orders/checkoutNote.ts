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
