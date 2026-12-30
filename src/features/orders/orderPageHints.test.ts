import { describe, expect, it } from 'vitest';
import {
  addBusinessDays,
  estimatedShipWindow,
  parseWaitAttempts,
  waitingRefresh,
  WAIT_FAST_ATTEMPTS,
} from './orderPageHints';

describe('waitingRefresh', () => {
  it('polls fast at first, then escalates and slows down', () => {
    expect(waitingRefresh(0)).toEqual({ delaySeconds: 3, escalated: false, nextAttempts: 1 });
    expect(waitingRefresh(WAIT_FAST_ATTEMPTS - 1).escalated).toBe(false);
    expect(waitingRefresh(WAIT_FAST_ATTEMPTS)).toEqual({
      delaySeconds: 15,
      escalated: true,
      nextAttempts: WAIT_FAST_ATTEMPTS + 1,
    });
  });

  it('treats garbage counters as a fresh wait', () => {
    expect(parseWaitAttempts(null)).toBe(0);
    expect(parseWaitAttempts('abc')).toBe(0);
    expect(parseWaitAttempts('-3')).toBe(0);
    expect(parseWaitAttempts('7')).toBe(7);
    expect(waitingRefresh(-1).nextAttempts).toBe(1);
  });
});

describe('estimatedShipWindow', () => {
  it('skips weekends: Friday order ships Tue–Fri', () => {
    // 2026-07-24 is a Friday.
    const w = estimatedShipWindow('2026-07-24 10:00:00');
    expect(w?.from.slice(0, 10)).toBe('2026-07-28');
    expect(w?.to.slice(0, 10)).toBe('2026-07-31');
  });

  it('weekday order stays within the week', () => {
    // 2026-07-27 is a Monday.
    const w = estimatedShipWindow('2026-07-27 10:00:00');
    expect(w?.from.slice(0, 10)).toBe('2026-07-29');
    expect(w?.to.slice(0, 10)).toBe('2026-08-03');
  });

  it('never fabricates a date from a malformed timestamp', () => {
    expect(estimatedShipWindow('not-a-date')).toBeNull();
    expect(estimatedShipWindow(null)).toBeNull();
    expect(addBusinessDays('2026-07-27 10:00:00', -1)).toBeNull();
  });
});
