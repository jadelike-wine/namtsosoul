import type { D1Database } from '@cloudflare/workers-types';
import {
  visibleStockChanged,
  type StockTransitionPurger,
} from '../products/stock.ts';
import type { OrderItemInput } from './db';
import { settleItemNote } from './itemNote.ts';
import { generatePublicId, isPublicIdConflict } from '../ids/publicId.ts';

export interface ReservationItem extends OrderItemInput {
  productId: number;
  publicId?: string;
  fileKey?: string | null;
  fileName?: string | null;
  fileMime?: string | null;
  fileSizeBytes?: number | null;
}

export type ReservationStatus =
  | 'active'
  | 'payment_pending'
  | 'settled'
  | 'released'
  | 'expired'
  | 'failed';

interface ReservationRow {
  public_id: string;
  items: string;
  status: ReservationStatus;
  expires_at: string;
  terminal_at: string | null;
}

interface StockTarget {
  productId: number;
  variantId: number | null;
  quantity: number;
}

interface StockUpdateRow {
  stock: number;
}

interface ProductPublicIdRow {
  id: number;
  public_id: string | null;
}

/** Combine lines that share the same finite stock target (for example extras). */
export function aggregateStockTargets(items: ReservationItem[]): StockTarget[] {
  const targets = new Map<string, StockTarget>();
  for (const item of items) {
    const variantId = item.stockShared ? null : (item.variantId ?? null);
    const key = variantId == null ? `p:${item.productId}` : `v:${variantId}`;
    const current = targets.get(key);
    if (current) current.quantity += item.quantity;
    else targets.set(key, { productId: item.productId, variantId, quantity: item.quantity });
  }
  return [...targets.values()];
}

function parseItems(value: string): ReservationItem[] | null {
  try {
    const items = JSON.parse(value) as ReservationItem[];
    if (
      !Array.isArray(items) ||
      items.length === 0 ||
      items.some(
        (item) =>
          !Number.isInteger(item.productId) ||
          item.productId < 1 ||
          !Number.isInteger(item.quantity) ||
          item.quantity < 1 ||
          !Number.isInteger(item.priceCents) ||
          item.priceCents < 0 ||
          (item.variantId != null && (!Number.isInteger(item.variantId) || item.variantId < 1)) ||
          (item.stockShared != null && typeof item.stockShared !== 'boolean') ||
          (item.publicId != null && (typeof item.publicId !== 'string' || !item.publicId.startsWith('itm_'))) ||
          (item.fileKey != null && typeof item.fileKey !== 'string') ||
          (item.fileName != null && typeof item.fileName !== 'string') ||
          (item.fileMime != null && typeof item.fileMime !== 'string') ||
          (item.fileSizeBytes != null && (!Number.isInteger(item.fileSizeBytes) || item.fileSizeBytes < 0)) ||
          typeof item.name !== 'string',
      )
    ) {
      return null;
    }
    // A note is display-only text on a hold that money may already be against.
    // An imperfect one is bounded or dropped here — never allowed to make the
    // snapshot, and with it the settlement of a paid order, unreadable.
    return items.map((item) => {
      const note = settleItemNote(item.note);
      if (note) return { ...item, note };
      const rest: ReservationItem = { ...item };
      delete rest.note;
      return rest;
    });
  } catch {
    return null;
  }
}

async function getReservation(db: D1Database, publicId: string): Promise<ReservationRow | null> {
  return db
    .prepare('SELECT public_id, items, status, expires_at, terminal_at FROM checkout_reservations WHERE public_id = ?')
    .bind(publicId)
    .first<ReservationRow>();
}

const ITEM_ID_LOOKUP_CHUNK = 40;

async function hasClaimedItemId(db: D1Database, publicIds: string[]): Promise<boolean> {
  for (let offset = 0; offset < publicIds.length; offset += ITEM_ID_LOOKUP_CHUNK) {
    const chunk = publicIds.slice(offset, offset + ITEM_ID_LOOKUP_CHUNK);
    const placeholders = chunk.map(() => '?').join(',');
    const existing = await db
      .prepare(
        `SELECT public_id FROM order_items WHERE public_id IN (${placeholders})
         UNION ALL SELECT public_id FROM order_item_ids WHERE public_id IN (${placeholders}) LIMIT 1`,
      )
      .bind(...chunk, ...chunk)
      .first<{ public_id: string }>();
    if (existing) return true;
  }
  return false;
}

async function publicIdsForProducts(
  db: D1Database,
  productIds: Iterable<number>,
): Promise<string[]> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT id, public_id FROM products WHERE id IN (${placeholders})`)
    .bind(...ids)
    .all<ProductPublicIdRow>();
  return (results ?? [])
    .map((row) => row.public_id)
    .filter((publicId): publicId is string => typeof publicId === 'string');
}

async function purgeTransitions(
  db: D1Database,
  productIds: Iterable<number>,
  purger?: StockTransitionPurger,
): Promise<void> {
  if (!purger) return;
  const publicIds = await publicIdsForProducts(db, productIds);
  if (publicIds.length > 0) await purger(publicIds);
}

async function releaseReservation(
  db: D1Database,
  publicId: string,
  terminalStatus: 'released' | 'expired' | 'failed' = 'released',
): Promise<{ released: boolean; changedProductIds: number[] }> {
  const row = await getReservation(db, publicId);
  if (!row || (row.status !== 'active' && row.status !== 'payment_pending')) {
    return { released: false, changedProductIds: [] };
  }
  const items = parseItems(row.items);
  if (!items) throw new Error(`Reservation ${publicId} has an invalid item snapshot.`);

  const targets = aggregateStockTargets(items);
  const releasableGuard =
    "EXISTS (SELECT 1 FROM checkout_reservations WHERE public_id = ? AND status IN ('active', 'payment_pending'))";
  const statements = targets.map((target) =>
    target.variantId == null
      ? db
          .prepare(
            `UPDATE products SET stock = stock + ? WHERE id = ? AND ${releasableGuard} RETURNING stock`,
          )
          .bind(target.quantity, target.productId, publicId)
      : db
          .prepare(
            `UPDATE product_variants SET stock = stock + ? WHERE id = ? AND ${releasableGuard} RETURNING stock`,
          )
          .bind(target.quantity, target.variantId, publicId),
  );
  statements.push(
    db
      .prepare(
        `UPDATE checkout_reservations
            SET status = ?, terminal_at = CASE WHEN ? = 'released' THEN terminal_at ELSE datetime('now') END
          WHERE public_id = ? AND status IN ('active', 'payment_pending')
          RETURNING public_id`,
      )
      .bind(terminalStatus, terminalStatus, publicId),
  );
  const results = await db.batch<StockUpdateRow & { public_id?: string }>(statements);
  const released = Boolean(results.at(-1)?.results[0]);
  if (!released) return { released: false, changedProductIds: [] };

  const changedProductIds = targets.flatMap((target, index) => {
    const after = results[index]?.results[0]?.stock;
    return typeof after === 'number' &&
      visibleStockChanged(target.variantId != null, after - target.quantity, after)
      ? [target.productId]
      : [];
  });
  return { released: true, changedProductIds };
}

/** Release one still-active reservation and put its inventory back exactly once. */
export async function releaseInventoryReservation(
  db: D1Database,
  publicId: string,
  purger?: StockTransitionPurger,
): Promise<boolean> {
  const result = await releaseReservation(db, publicId);
  await purgeTransitions(db, result.changedProductIds, purger);
  return result.released;
}

/** Release stock for a provider-confirmed terminal result while retaining its snapshot. */
export async function markInventoryReservationTerminal(
  db: D1Database,
  publicId: string,
  status: 'expired' | 'failed',
  purger?: StockTransitionPurger,
): Promise<boolean> {
  const result = await releaseReservation(db, publicId, status);
  await purgeTransitions(db, result.changedProductIds, purger);
  return result.released;
}

/**
 * Reclaim expired self-rendered Lightning and Demo payments before a new hold.
 * Hosted methods release only from verified provider expiry/failure webhooks: a
 * payment may have completed before local expiry while its webhook is delayed.
 */
export async function releaseExpiredReservations(
  db: D1Database,
  limit = 50,
  purger?: StockTransitionPurger,
): Promise<void> {
  const { results } = await db
    .prepare(
      "SELECT public_id FROM checkout_reservations WHERE payment_method IN ('lightning', 'demo') AND status = 'active' AND expires_at <= datetime('now') ORDER BY expires_at LIMIT ?",
    )
    .bind(limit)
    .all<{ public_id: string }>();
  const changedProductIds: number[] = [];
  for (const row of results ?? []) {
    const released = await releaseReservation(
      db,
      row.public_id,
      'expired',
    );
    changedProductIds.push(...released.changedProductIds);
  }
  await purgeTransitions(db, changedProductIds, purger);
}

/** Expire one locally authoritative self-rendered hold during a status read. */
export async function expireSelfRenderedReservation(
  db: D1Database,
  publicId: string,
  purger?: StockTransitionPurger,
): Promise<boolean> {
  const eligible = await db
    .prepare(
      `SELECT public_id FROM checkout_reservations
       WHERE public_id = ? AND payment_method IN ('lightning', 'demo')
         AND status = 'active' AND expires_at <= datetime('now')`,
    )
    .bind(publicId)
    .first<{ public_id: string }>();
  if (!eligible) return false;
  const released = await releaseReservation(
    db,
    publicId,
    'expired',
  );
  await purgeTransitions(db, released.changedProductIds, purger);
  return released.released;
}

/**
 * Atomically claim all requested stock. The reservation row is inserted only if
 * every aggregated stock target is available; decrements are conditional on that
 * row, so a failed multi-line reservation cannot partially consume inventory.
 */
export async function reserveInventory(
  db: D1Database,
  publicId: string,
  items: ReservationItem[],
  ttlSeconds: number,
  paymentMethod: 'stripe' | 'opennode' | 'lightning' | 'demo' | 'paypal',
  purger?: StockTransitionPurger,
): Promise<boolean> {
  if (items.length === 0 || !Number.isInteger(ttlSeconds) || ttlSeconds < 60) return false;
  await releaseExpiredReservations(db, 50, purger);

  const targets = aggregateStockTargets(items);
  const checks: string[] = [];
  const checkValues: (number | string)[] = [];
  // Recheck both option dimensions inside the transaction that claims stock.
  checks.push(`NOT EXISTS (
    SELECT 1 FROM json_each(?) AS choice
    JOIN products p ON p.id = json_extract(choice.value, '$.productId')
    WHERE (
      json_type(choice.value, '$.sizeVariantId') IS NULL AND EXISTS (
        SELECT 1 FROM product_variants s WHERE s.product_id = p.id AND s.is_style = 1
      )
    ) OR (
      json_type(choice.value, '$.sizeVariantId') IS NOT NULL AND (
        p.active != 1 OR NOT EXISTS (
          SELECT 1 FROM product_variants s WHERE s.id = json_extract(choice.value, '$.variantId')
            AND s.product_id = p.id AND s.is_style = 1 AND s.active = 1 AND s.stock_shared = 0
        ) OR CASE WHEN json_type(choice.value, '$.sizeVariantId') = 'null'
          THEN EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.is_style = 0 AND v.active = 1)
          ELSE NOT EXISTS (SELECT 1 FROM product_variants v WHERE v.id = json_extract(choice.value, '$.sizeVariantId')
            AND v.product_id = p.id AND v.is_style = 0 AND v.active = 1)
        END
      )
    )
  )`);
  checkValues.push(JSON.stringify(items.map(({ productId, variantId, sizeVariantId }) =>
    ({ productId, variantId, sizeVariantId }))));
  // The shared pool is product-level, but the selected option must still be
  // active and belong to that product when the atomic reservation is made.
  const sharedSelections = items.filter((item) => item.stockShared);
  if (sharedSelections.length) {
    if (sharedSelections.some((item) => !item.variantId)) return false;
    checks.push(`NOT EXISTS (
      SELECT 1 FROM json_each(?) AS choice
      LEFT JOIN product_variants v ON v.id = json_extract(choice.value, '$[0]')
        AND v.product_id = json_extract(choice.value, '$[1]')
      WHERE v.id IS NULL OR v.active != 1 OR v.stock_shared != 1
    )`);
    checkValues.push(JSON.stringify(sharedSelections.map((item) => [item.variantId, item.productId])));
  }
  if (paymentMethod === 'paypal') {
    checks.push(`EXISTS (SELECT 1 FROM paypal_checkouts
      WHERE public_id = ? AND status = 'pending' AND expires_at > datetime('now'))`);
    checkValues.push(publicId);
  }
  checks.push(`NOT EXISTS (
    SELECT 1 FROM json_each(?) AS target
    LEFT JOIN products p ON p.id = json_extract(target.value, '$.productId') AND p.active = 1
    LEFT JOIN product_variants v ON v.id = json_extract(target.value, '$.variantId')
      AND v.product_id = p.id AND v.active = 1
    WHERE COALESCE(CASE WHEN json_extract(target.value, '$.variantId') IS NULL THEN p.stock ELSE v.stock END, -1)
      < json_extract(target.value, '$.quantity')
  )`);
  checkValues.push(JSON.stringify(targets));

  let results: D1Result<(StockUpdateRow & { public_id?: string })>[] | null = null;
  let claimedItems: ReservationItem[] = [];
  let claimStatementCount = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    claimedItems = items.map((item) => ({
      ...item,
      publicId: item.publicId ?? generatePublicId('orderItem'),
    }));

    // Transitional guard while historical order-item IDs are being registered.
    if (await hasClaimedItemId(db, claimedItems.map((item) => item.publicId!))) {
      items = items.map((item) => ({ ...item, publicId: undefined }));
      continue;
    }

    // This snapshot includes fresh item IDs. A concurrent reservation of the
    // same checkout may win the insert; only the winner can claim/debit stock.
    const snapshot = JSON.stringify(claimedItems);
    const insert = db
      .prepare(
        `INSERT INTO checkout_reservations (public_id, items, payment_method, expires_at)
         SELECT ?, ?, ?, datetime('now', ?)
          WHERE ${checks.join(' AND ')}
         ON CONFLICT(public_id) DO NOTHING
         RETURNING public_id`,
      )
      .bind(publicId, snapshot, paymentMethod, `+${ttlSeconds} seconds`, ...checkValues);
    const claims = claimedItems.map((item) =>
      db
        .prepare(
          `INSERT INTO order_item_ids (public_id, order_public_id)
           SELECT ?, ? WHERE EXISTS (
             SELECT 1 FROM checkout_reservations WHERE public_id = ? AND status = 'active' AND items = ?
           )`,
        )
        .bind(item.publicId, publicId, publicId, snapshot),
    );
    claimStatementCount = claims.length;
    const activeGuard =
      "EXISTS (SELECT 1 FROM checkout_reservations WHERE public_id = ? AND status = 'active' AND items = ?)";
    const decrements = targets.map((target) =>
      target.variantId == null
        ? db
            .prepare(
              `UPDATE products SET stock = stock - ? WHERE id = ? AND ${activeGuard} RETURNING stock`,
            )
            .bind(target.quantity, target.productId, publicId, snapshot)
        : db
            .prepare(
              `UPDATE product_variants SET stock = stock - ? WHERE id = ? AND ${activeGuard} RETURNING stock`,
            )
            .bind(target.quantity, target.variantId, publicId, snapshot),
    );
    try {
      results = await db.batch<StockUpdateRow & { public_id?: string }>([insert, ...claims, ...decrements]);
      break;
    } catch (err) {
      if (!isPublicIdConflict(err)) throw err;
      items = items.map((item) => ({ ...item, publicId: undefined }));
    }
  }
  if (!results) throw new Error('order item identity collision retry exhausted');
  const reserved = Boolean(results[0]?.results[0]);
  if (!reserved) return false;

  const changedProductIds = targets.flatMap((target, index) => {
    const after = results[index + 1 + claimStatementCount]?.results[0]?.stock;
    return typeof after === 'number' &&
      visibleStockChanged(target.variantId != null, after + target.quantity, after)
      ? [target.productId]
      : [];
  });
  await purgeTransitions(db, changedProductIds, purger);
  return true;
}

/** Load the server-side item snapshot for settlement; null means not reservable. */
export async function getActiveReservationItems(
  db: D1Database,
  publicId: string,
): Promise<ReservationItem[] | null> {
  const row = await getReservation(db, publicId);
  return row && (row.status === 'active' || row.status === 'payment_pending')
    ? parseItems(row.items)
    : null;
}

export interface SettlementReservation {
  items: ReservationItem[];
  status: ReservationStatus;
}

/** Load an authoritative snapshot for ordinary or late settlement. */
export async function getSettlementReservation(
  db: D1Database,
  publicId: string,
): Promise<SettlementReservation | null> {
  const row = await getReservation(db, publicId);
  if (!row || !['active', 'payment_pending', 'expired', 'failed'].includes(row.status)) return null;
  const items = parseItems(row.items);
  return items ? { items, status: row.status } : null;
}

/** Snapshot used by the unadvertised machine-readable status route. */
export async function getReservationStatusSnapshot(
  db: D1Database,
  publicId: string,
): Promise<SettlementReservation | null> {
  const row = await getReservation(db, publicId);
  if (!row) return null;
  const items = parseItems(row.items);
  return items ? { items, status: row.status } : null;
}

/** Protect a delayed payment from ordinary hosted-session expiry reclamation. */
export async function markInventoryReservationPaymentPending(
  db: D1Database,
  publicId: string,
): Promise<void> {
  await db
    .prepare(
      "UPDATE checkout_reservations SET status = 'payment_pending' WHERE public_id = ? AND status = 'active'",
    )
    .bind(publicId)
    .run();
}
