/**
 * Tracking port (ports-and-adapters), mirroring PaymentProvider / EmailProvider.
 *
 * A cross-border store ships with several carriers — DHL Express and DHL
 * eCommerce alone are different products with different number formats — so the
 * app never talks to a carrier. It registers a (carrier, number) pair once and
 * reads back a normalised snapshot, and an adapter (17TRACK today) fans that out
 * to whichever carrier actually has the parcel.
 *
 * The status enum is deliberately small and carrier-neutral: it is what the
 * customer timeline, the "delivered" email and the admin badge all key off.
 */

export type TrackingStatus =
  | 'info_received' // carrier has the number, no physical scan yet
  | 'in_transit'
  | 'out_for_delivery'
  | 'available_for_pickup'
  | 'delivered'
  | 'exception' // failed attempt, customs hold, damage
  | 'expired' // the aggregator gave up on this number
  | 'not_found'
  | 'other';

/** One scan in the parcel's history, oldest first once ordered. */
export interface TrackingEvent {
  /** Carrier-neutral stage, mapped by the adapter. */
  status: TrackingStatus;
  /**
   * The carrier's finer-grained reason, kept raw (`InTransit_CustomsProcessing`,
   * `DeliveryFailure_NoBody`, …). For a China→US shipment the customs sub-statuses
   * are the difference between "it's moving" and "we need to act", so they are
   * carried through instead of being flattened into `in_transit`.
   */
  subStatus: string | null;
  /** Carrier's own wording, shown verbatim so nothing is lost in translation. */
  description: string;
  location: string | null;
  /** ISO-8601 UTC. */
  at: string;
}

export interface TrackingSnapshot {
  number: string;
  /** The aggregator's own sub-status for the latest state, if any. */
  subStatus: string | null;
  /** Our carrier code (`dhl_express`, …), echoed back for the caller's sanity. */
  carrier: string | null;
  status: TrackingStatus;
  events: TrackingEvent[];
  /** First moment the carrier reported `delivered`, if it has. */
  deliveredAt: string | null;
}

export interface TrackingRef {
  carrier: string | null;
  number: string;
}

export interface TrackingProvider {
  /** Start tracking a number. Idempotent: re-registering is harmless. */
  register(refs: TrackingRef[]): Promise<void>;
  /** Latest normalised state for each number; unknown numbers are omitted. */
  fetch(refs: TrackingRef[]): Promise<TrackingSnapshot[]>;
}

/** Order the timeline newest-first for display, without mutating the input. */
export function newestFirst(events: TrackingEvent[]): TrackingEvent[] {
  return [...events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** The furthest-along status wins, so a later "in_transit" cannot undo "delivered". */
const STATUS_RANK: Record<TrackingStatus, number> = {
  not_found: 0,
  info_received: 1,
  expired: 1,
  in_transit: 2,
  available_for_pickup: 3,
  out_for_delivery: 4,
  exception: 2, // does not outrank a delivery that already happened
  delivered: 5,
  other: 0,
};

export function furthestStatus(statuses: TrackingStatus[]): TrackingStatus {
  let best: TrackingStatus = 'other';
  for (const s of statuses) {
    if (STATUS_RANK[s] > STATUS_RANK[best]) best = s;
  }
  return best;
}
