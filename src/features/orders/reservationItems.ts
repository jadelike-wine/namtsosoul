import type { Product } from '../products/db.ts';
import type { ReservationItem } from './reservations.ts';
import { entitlementWriterActive } from '../digitalDelivery/rollout.ts';
import { settleItemNote } from './itemNote.ts';

/**
 * A priced checkout line, before it becomes a reservation snapshot.
 * Owned here rather than in the checkout route so the snapshot builder can be
 * tested directly — it is the single place a digital entitlement crosses from
 * live product state into the immutable record the buyer is owed.
 */
export interface ReservationLine {
  product: Product;
  qty: number;
  name: string; // composed: product + variant + extras
  unitPriceCents: number; // variant/base + extras
  variantId: number | null;
  stockShared?: boolean;
  /** A validated wrist measurement for a custom-size line. It is folded into
   *  `name` for the immutable record; this field lets the checkout rules see it. */
  customSize?: string;
  /** The buyer's note for this line (already normalized); absent = none. */
  note?: string;
}

export interface LineDraft extends ReservationLine {
  availableStock: number; // variant stock if a variant, else product stock
}

/**
 * Build the reservation snapshot for a set of checkout lines.
 *
 * The entitlement is copied from the product row HERE, before provider handoff,
 * because settlement reloads this snapshot and never re-reads product state: a
 * buyer receives the file that was attached when their checkout began.
 *
 * The item note rides the same snapshot for the same reason: it is written to
 * D1 once, at checkout, and settlement reads it back. It never goes through a
 * payment provider's metadata, whose size and character limits differ per rail
 * and would silently truncate buyer text.
 *
 * Gated at release 3 — the fulfillment *compatibility* release — deliberately
 * one release before attachment is enabled. A file attached under release 4
 * survives a rollback in D1, and shoppers keep buying, so release 3 must
 * already write this or those checkouts settle with no entitlement at all.
 */
export const reservationItems = (lines: ReservationLine[]): ReservationItem[] =>
  lines.map((line) => {
    const note = settleItemNote(line.note);
    return {
      productId: line.product.id,
      variantId: line.variantId,
      ...(line.stockShared ? { stockShared: true } : {}),
      name: line.name,
      priceCents: line.unitPriceCents,
      quantity: line.qty,
      ...(note ? { note } : {}),
      ...(entitlementWriterActive() && line.product.file_key
        ? {
            fileKey: line.product.file_key,
            fileName: line.product.file_name,
            fileMime: line.product.file_mime,
            fileSizeBytes: line.product.file_size_bytes,
          }
        : {}),
    };
  });

/**
 * Compact line snapshot kept beside a pending payment (pending_payments.items):
 * [{ id, v, q, n, p, s, nt }]. Read back by pendingToPaidOrder. `nt` is the
 * item note — absent, not empty, when a line has none, so a cart without notes
 * is recorded exactly as it was before notes existed.
 */
export function compactItemsJson(items: ReservationItem[]): string {
  return JSON.stringify(
    items.map((item) => {
      const note = settleItemNote(item.note);
      return {
        id: item.productId,
        v: item.variantId ?? null,
        q: item.quantity,
        n: item.name,
        p: item.priceCents,
        ...(item.stockShared ? { s: 1 } : {}),
        ...(note ? { nt: note } : {}),
      };
    }),
  );
}
