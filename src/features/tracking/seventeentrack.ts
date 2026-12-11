import type {
  TrackingEvent,
  TrackingProvider,
  TrackingRef,
  TrackingSnapshot,
  TrackingStatus,
} from './provider';
import { furthestStatus } from './provider';

/**
 * 17TRACK adapter (https://api.17track.net, API v2.2).
 *
 * Why an aggregator rather than the carrier's own API: a cross-border store
 * ships DHL Express *and* DHL eCommerce, and those are separate products with
 * separate numbers and separate developer programmes. 17TRACK takes a bare
 * tracking number, identifies the carrier itself, and returns one normalised
 * history — so the app has one integration instead of one per carrier.
 *
 * Plain `fetch` + an API key, no SDK (same rule as the Shippo and Stripe
 * adapters). The transport is injectable so the parsing and batching are
 * unit-tested without a network or a key.
 *
 * WIRE FORMAT: the field names below follow the published v2.4 reference. They
 * are read tolerantly — every accessor falls back rather than throwing — because
 * a single wrong guess must degrade to "no events yet", never to a failed sync
 * that loses a delivery notification. Validate against one real response before
 * relying on the timeline in production.
 */

const BASE = 'https://api.17track.net';
// v2.4 is the current API version (v2.2 stays online but new integrations
// should not be written against it).
const REGISTER_PATH = '/track/v2.4/register';
/** 17TRACK caps gettrackinfo at 40 numbers per call. */
const MAX_PER_CALL = 40;

export interface SeventeenTrackOptions {
  /** Test seam: replaced by a stub in unit tests. */
  transport?: (path: string, body: unknown) => Promise<unknown>;
}

interface RawEvent {
  time_iso?: string;
  time_utc?: string;
  description?: string;
  location?: string;
  stage?: string;
  // The reference spells this differently across versions; all three are read.
  substage?: string;
  substatus?: string;
  sub_status?: string;
}

interface RawAccepted {
  number?: string;
  track_info?: {
    tracking?: { providers?: Array<{ events?: RawEvent[] }> };
    latest_status?: { status?: string; sub_status?: string };
    time_metrics?: { delivered_at?: string };
  };
}

/** 17TRACK stage → our carrier-neutral status. Unknown stages fall to `other`. */
export function mapStage(stage: string | null | undefined): TrackingStatus {
  switch ((stage ?? '').trim()) {
    case 'InfoReceived':
      return 'info_received';
    case 'InTransit':
    case 'Pickup': // handed to the next leg — still moving, not yet out
      return 'in_transit';
    case 'OutForDelivery':
      return 'out_for_delivery';
    case 'AvailableForPickup':
      return 'available_for_pickup';
    case 'Delivered':
      return 'delivered';
    case 'DeliveryFailure':
    case 'Exception':
    case 'Undelivered':
    case 'Returning':
    case 'Returned':
      return 'exception';
    case 'Expired':
      return 'expired';
    case 'NotFound':
      return 'not_found';
    default:
      return 'other';
  }
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function eventTime(e: RawEvent): string | null {
  // time_iso is the carrier's local clock with an offset; time_utc is the one
  // safe to sort across carriers. Prefer UTC, fall back, and drop anything the
  // Date parser rejects rather than emitting an Invalid Date downstream.
  for (const candidate of [e.time_utc, e.time_iso]) {
    const raw = str(candidate);
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return null;
}

function toEvent(e: RawEvent): TrackingEvent | null {
  const at = eventTime(e);
  if (!at) return null;
  return {
    status: mapStage(e.stage),
    subStatus: str(e.substage) ?? str(e.substatus) ?? str(e.sub_status),
    description: str(e.description) ?? '',
    location: str(e.location),
    at,
  };
}

/** Drop exact repeats: aggregators re-report the same scan across providers. */
function dedupe(events: TrackingEvent[]): TrackingEvent[] {
  const seen = new Set<string>();
  const out: TrackingEvent[] = [];
  for (const e of events) {
    const key = `${e.at}|${e.status}|${e.description}|${e.location ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** Parse one `accepted` entry into our snapshot shape. Pure; exported for tests. */
export function parseTrackingEntry(entry: RawAccepted, carrier: string | null): TrackingSnapshot | null {
  const number = str(entry.number);
  if (!number) return null;
  const info = entry.track_info;
  const rawEvents = (info?.tracking?.providers ?? []).flatMap((p) => p.events ?? []);
  const events = dedupe(rawEvents.map(toEvent).filter((e): e is TrackingEvent => e !== null));

  // The headline status prefers the aggregator's own verdict, then the furthest
  // stage among the events, then a bare "we know the number".
  const reported = mapStage(info?.latest_status?.status);
  const status = reported !== 'other' ? reported : furthestStatus(events.map((e) => e.status));
  const subStatus = str(info?.latest_status?.sub_status);

  const deliveredAt =
    str(info?.time_metrics?.delivered_at) ??
    events.filter((e) => e.status === 'delivered').map((e) => e.at).pop() ??
    null;

  return { number, carrier, status, subStatus, events, deliveredAt };
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function createSeventeenTrack(
  apiKey: string,
  options: SeventeenTrackOptions = {},
): TrackingProvider {
  const transport =
    options.transport ??
    (async (path: string, body: unknown) => {
      const res = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { '17token': apiKey, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`17TRACK ${path} failed: ${res.status}`);
      return res.json();
    });

  /** 17TRACK answers 200 with a non-zero `code` for most failures. */
  const call = async (path: string, body: unknown): Promise<{ data?: { accepted?: unknown[] } }> => {
    const payload = (await transport(path, body)) as {
      code?: number;
      message?: string;
      data?: { accepted?: unknown[] };
    };
    if (typeof payload?.code === 'number' && payload.code !== 0) {
      throw new Error(`17TRACK ${path} rejected: ${payload.code} ${payload.message ?? ''}`.trim());
    }
    return payload ?? {};
  };

  return {
    async register(refs: TrackingRef[]): Promise<void> {
      // Number only: 17TRACK auto-detects the carrier, which is what keeps a
      // China→US DHL parcel (Express AWB or eCommerce number) working without a
      // carrier-id table that would rot.
      const payload = refs
        .map((r) => str(r.number))
        .filter((n): n is string => n !== null)
        .map((number) => ({ number }));
      for (const batch of chunk(payload, MAX_PER_CALL)) {
        if (batch.length > 0) await call(REGISTER_PATH, batch);
      }
    },

    async fetch(refs: TrackingRef[]): Promise<TrackingSnapshot[]> {
      const byNumber = new Map<string, string | null>();
      for (const r of refs) {
        const n = str(r.number);
        if (n) byNumber.set(n, r.carrier);
      }
      const out: TrackingSnapshot[] = [];
      for (const batch of chunk([...byNumber.keys()], MAX_PER_CALL)) {
        const res = await call('/track/v2.4/gettrackinfo', batch.map((number) => ({ number })));
        for (const entry of (res.data?.accepted ?? []) as RawAccepted[]) {
          const parsed = parseTrackingEntry(entry, byNumber.get(str(entry.number) ?? '') ?? null);
          if (parsed) out.push(parsed);
        }
      }
      return out;
    },
  };
}
