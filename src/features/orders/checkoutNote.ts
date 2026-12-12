export const MAX_ORDER_NOTE_LENGTH = 500;

/** Null means invalid; an empty string is a valid optional note. */
export function parseOrderNote(raw: unknown, required: boolean): string | null {
  if (raw != null && typeof raw !== 'string') return null;
  const note = (raw ?? '').trim();
  if (note.length > MAX_ORDER_NOTE_LENGTH || (required && !note)) return null;
  return note;
}

export async function saveCheckoutNote(db: D1Database, publicId: string, note: string): Promise<void> {
  if (note) await db.prepare('INSERT INTO checkout_notes (order_public_id, note) VALUES (?, ?)').bind(publicId, note).run();
}

export async function getCheckoutNote(db: D1Database, publicId: string | null): Promise<string | null> {
  if (!publicId) return null;
  const row = await db.prepare('SELECT note FROM checkout_notes WHERE order_public_id = ?').bind(publicId).first<{ note: string }>();
  return row?.note ?? null;
}
