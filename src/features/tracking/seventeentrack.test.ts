import { describe, it, expect } from 'vitest';
import {
  createSeventeenTrack,
  mapStage,
  parseTrackingEntry,
} from './seventeentrack';
import { furthestStatus, newestFirst, type TrackingEvent } from './provider';

describe('mapStage', () => {
  it('keeps the customs sub-status, which is the actionable one cross-border', () => {
    // "in transit" covers both "flying to LAX" and "held at customs". Only the
    // sub-status tells the merchant which one they are looking at.
    const snap = parseTrackingEntry(
      {
        number: 'C1',
        track_info: {
          latest_status: { status: 'InTransit', sub_status: 'InTransit_CustomsProcessing' },
          tracking: {
            providers: [
              {
                events: [
                  {
                    time_utc: '2026-12-04T00:00:00Z',
                    stage: 'InTransit',
                    substage: 'InTransit_CustomsProcessing',
                    description: 'Held at customs',
                  },
                ],
              },
            ],
          },
        },
      },
      null,
    )!;
    expect(snap.status).toBe('in_transit');
    expect(snap.subStatus).toBe('InTransit_CustomsProcessing');
    expect(snap.events[0]!.subStatus).toBe('InTransit_CustomsProcessing');
  });

  it('maps the stages a China→US parcel actually passes through', () => {
    expect(mapStage('InfoReceived')).toBe('info_received');
    expect(mapStage('InTransit')).toBe('in_transit');
    expect(mapStage('OutForDelivery')).toBe('out_for_delivery');
    expect(mapStage('AvailableForPickup')).toBe('available_for_pickup');
    expect(mapStage('Delivered')).toBe('delivered');
  });

  it('treats every failure wording as the same exception bucket', () => {
    // A failed attempt, a customs hold and a return all read the same to the
    // merchant ("this needs attention"), so they must not scatter into `other`.
    for (const stage of ['DeliveryFailure', 'Exception', 'Undelivered', 'Returning', 'Returned']) {
      expect(mapStage(stage)).toBe('exception');
    }
  });

  it('falls back to `other` for a stage it does not know', () => {
    // A new aggregator stage must degrade quietly, not throw mid-sync.
    expect(mapStage('SomeFutureStage')).toBe('other');
    expect(mapStage(undefined)).toBe('other');
    expect(mapStage('')).toBe('other');
  });
});

describe('parseTrackingEntry', () => {
  const entry = {
    number: '1234567890',
    track_info: {
      latest_status: { status: 'InTransit' },
      tracking: {
        providers: [
          {
            events: [
              { time_utc: '2026-12-01T08:00:00Z', description: 'Picked up', location: 'Shenzhen', stage: 'InTransit' },
              { time_utc: '2026-11-30T20:00:00Z', description: 'Info received', stage: 'InfoReceived' },
            ],
          },
        ],
      },
    },
  };

  it('orders events oldest-first and keeps the carrier wording verbatim', () => {
    const snap = parseTrackingEntry(entry, 'dhl_express');
    expect(snap).not.toBeNull();
    expect(snap!.carrier).toBe('dhl_express');
    expect(snap!.status).toBe('in_transit');
    expect(snap!.events.map((e) => e.description)).toEqual(['Info received', 'Picked up']);
    expect(snap!.events[0]!.location).toBeNull();
    expect(snap!.events[1]!.location).toBe('Shenzhen');
  });

  it('derives the headline status from the events when the aggregator is silent', () => {
    const noVerdict = { ...entry, track_info: { ...entry.track_info, latest_status: undefined } };
    expect(parseTrackingEntry(noVerdict, null)!.status).toBe('in_transit');
  });

  it('records the delivery moment when it has happened', () => {
    const delivered = {
      number: 'X1',
      track_info: {
        latest_status: { status: 'Delivered' },
        tracking: {
          providers: [
            { events: [{ time_utc: '2026-12-05T15:30:00Z', description: 'Delivered', stage: 'Delivered' }] },
          ],
        },
      },
    };
    const snap = parseTrackingEntry(delivered, null)!;
    expect(snap.status).toBe('delivered');
    expect(snap.deliveredAt).toBe('2026-12-05T15:30:00.000Z');
  });

  it('collapses the same scan reported by two providers', () => {
    // 17TRACK fans out to several carriers; a handoff re-reports the last scan.
    const duplicated = {
      number: 'X2',
      track_info: {
        tracking: {
          providers: [
            { events: [{ time_utc: '2026-12-02T00:00:00Z', description: 'Arrived', location: 'LAX', stage: 'InTransit' }] },
            { events: [{ time_utc: '2026-12-02T00:00:00Z', description: 'Arrived', location: 'LAX', stage: 'InTransit' }] },
          ],
        },
      },
    };
    expect(parseTrackingEntry(duplicated, null)!.events).toHaveLength(1);
  });

  it('drops events with an unusable timestamp instead of emitting Invalid Date', () => {
    const junk = {
      number: 'X3',
      track_info: {
        tracking: {
          providers: [
            { events: [{ description: 'no time', stage: 'InTransit' }] },
            { events: [{ time_utc: 'not-a-date', stage: 'InTransit' }] },
          ],
        },
      },
    };
    expect(parseTrackingEntry(junk, null)!.events).toEqual([]);
  });

  it('returns null when the entry carries no number', () => {
    expect(parseTrackingEntry({ track_info: {} }, null)).toBeNull();
  });
});

describe('createSeventeenTrack', () => {
  const stub = (responses: unknown[]) => {
    const calls: Array<{ path: string; body: unknown }> = [];
    let i = 0;
    return {
      calls,
      transport: async (path: string, body: unknown) => {
        calls.push({ path, body });
        return responses[i++];
      },
    };
  };

  it('registers numbers without a carrier id, so auto-detection does the work', async () => {
    const s = stub([{ code: 0, data: { accepted: [] } }]);
    const provider = createSeventeenTrack('key', { transport: s.transport });
    await provider.register([
      { carrier: 'dhl_express', number: '1234567890' },
      { carrier: 'dhl_ecommerce', number: 'GM123' },
    ]);
    expect(s.calls[0]!.path).toBe('/track/v2.4/register');
    expect(s.calls[0]!.body).toEqual([{ number: '1234567890' }, { number: 'GM123' }]);
  });

  it('skips blank numbers rather than registering a junk entry', async () => {
    const s = stub([{ code: 0, data: {} }]);
    const provider = createSeventeenTrack('key', { transport: s.transport });
    await provider.register([{ carrier: null, number: '   ' }]);
    expect(s.calls).toHaveLength(0);
  });

  it('batches at 40 numbers per call', async () => {
    const s = stub([{ code: 0, data: { accepted: [] } }, { code: 0, data: { accepted: [] } }]);
    const provider = createSeventeenTrack('key', { transport: s.transport });
    const refs = Array.from({ length: 41 }, (_, i) => ({ carrier: null, number: String(i) }));
    await provider.fetch(refs);
    expect(s.calls).toHaveLength(2);
    expect((s.calls[0]!.body as unknown[]).length).toBe(40);
    expect((s.calls[1]!.body as unknown[]).length).toBe(1);
  });

  it('surfaces a non-zero code as an error so the caller can back off', async () => {
    const s = stub([{ code: -1, message: 'invalid token' }]);
    const provider = createSeventeenTrack('key', { transport: s.transport });
    await expect(provider.fetch([{ carrier: null, number: '1' }])).rejects.toThrow(/invalid token/);
  });

  it('returns one snapshot per known number and omits unknown ones', async () => {
    const s = stub([
      {
        code: 0,
        data: {
          accepted: [
            { number: 'A1', track_info: { latest_status: { status: 'Delivered' } } },
            { number: 'B2', track_info: { latest_status: { status: 'InTransit' } } },
          ],
        },
      },
    ]);
    const provider = createSeventeenTrack('key', { transport: s.transport });
    const out = await provider.fetch([
      { carrier: 'dhl_express', number: 'A1' },
      { carrier: null, number: 'B2' },
      { carrier: null, number: 'MISSING' },
    ]);
    expect(out.map((o) => o.number)).toEqual(['A1', 'B2']);
    expect(out[0]!.carrier).toBe('dhl_express');
  });
});

describe('status helpers', () => {
  it('never lets a later transit scan undo a delivery', () => {
    expect(furthestStatus(['in_transit', 'delivered', 'in_transit'])).toBe('delivered');
    expect(furthestStatus(['out_for_delivery', 'in_transit'])).toBe('out_for_delivery');
    expect(furthestStatus([])).toBe('other');
  });

  it('sorts a timeline newest-first for display without mutating it', () => {
    const events: TrackingEvent[] = [
      { status: 'info_received', subStatus: null, description: 'a', location: null, at: '2026-12-01T00:00:00Z' },
      { status: 'delivered', subStatus: null, description: 'b', location: null, at: '2026-12-03T00:00:00Z' },
    ];
    expect(newestFirst(events).map((e) => e.description)).toEqual(['b', 'a']);
    expect(events[0]!.description).toBe('a');
  });
});
