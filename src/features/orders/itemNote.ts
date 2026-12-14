/**
 * A buyer's note for ONE cart line — a custom request, a gift message, anything
 * that is about this item rather than the whole order. Plain text only: it is
 * rendered as text (never markup) and never feeds a price, a stock decision, a
 * SKU, or the item name.
 *
 * Distinct from the ORDER note (features/orders/checkoutNote.ts), which belongs
 * to the whole order (delivery instructions, a custom size given at checkout).
 * Pure (no bindings) so it is unit-testable and shared by the cart cookie
 * parser, the add-to-cart route, and checkout.
 */
export const MAX_ITEM_NOTE_LENGTH = 300;

// Everything C0 except tab, plus DEL: invisible in a textarea, but they would
// travel into the order snapshot, the admin page, and the confirmation email.
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

// Either half of a surrogate pair on its own. A `maxlength` cut can split an
// emoji, and a lone half is not valid text to store or send.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Normalize a submitted note. Null means invalid (not text, or too long);
 * '' means no note. An all-whitespace note is the same as none, so a line can
 * never be split from its twin by invisible characters.
 */
export function parseItemNote(raw: unknown): string | null {
  if (raw == null) return '';
  if (typeof raw !== 'string') return null;
  // A form post delivers textarea newlines as CRLF. Store LF, so one newline is
  // always one character wherever the note is counted or shown.
  const note = raw
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, '')
    .replace(LONE_SURROGATE, '\uFFFD')
    .trim();
  return note.length > MAX_ITEM_NOTE_LENGTH ? null : note;
}

/** True when a value is a note as this module stores it (already normalized). */
export function isStoredItemNote(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && parseItemNote(value) === value;
}

/**
 * Best-effort read of a note that is already attached to money in flight — a
 * reservation or pending-payment snapshot being settled. Unlike parseItemNote
 * this never rejects: a payment that has been taken must not fail to record
 * because one display field is imperfect. Bad input is bounded (or dropped when
 * it is not text at all), and the order still lands.
 */
export function settleItemNote(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const note = raw
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, '')
    .replace(LONE_SURROGATE, '\uFFFD')
    .trim()
    .slice(0, MAX_ITEM_NOTE_LENGTH)
    // The slice may have split a surrogate pair at the limit.
    .replace(/[\uD800-\uDBFF]$/, '');
  return note || null;
}
