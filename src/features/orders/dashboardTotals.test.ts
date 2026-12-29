import { describe, expect, it } from 'vitest';
import { bucketDailyTotals } from './db';

describe('bucketDailyTotals', () => {
  // 2026-01-15T12:00:00Z — midday UTC, evening in Shanghai, morning in New York.
  const now = Date.parse('2026-01-15T12:00:00Z');

  it('zero-fills the requested window in order', () => {
    const out = bucketDailyTotals([], 3, 'UTC', now);
    expect(out.map((d) => d.day)).toEqual(['2026-01-13', '2026-01-14', '2026-01-15']);
    expect(out.every((d) => d.orders === 0 && d.total_cents === 0)).toBe(true);
  });

  it('cuts days on the store calendar, not UTC', () => {
    // 2026-01-14 20:00 UTC is already 2026-01-15 in Asia/Shanghai (UTC+8)
    // but still 2026-01-14 in America/New_York (UTC-5).
    const rows = [{ created_at: '2026-01-14 20:00:00', net_cents: 1000 }];
    const shanghai = bucketDailyTotals(rows, 3, 'Asia/Shanghai', now);
    expect(shanghai.find((d) => d.day === '2026-01-15')).toMatchObject({
      orders: 1,
      total_cents: 1000,
    });
    const newYork = bucketDailyTotals(rows, 3, 'America/New_York', now);
    expect(newYork.find((d) => d.day === '2026-01-14')).toMatchObject({
      orders: 1,
      total_cents: 1000,
    });
  });

  it('sums net cents and drops rows outside the window', () => {
    const rows = [
      { created_at: '2026-01-15 01:00:00', net_cents: 500 },
      { created_at: '2026-01-15T23:30:00Z', net_cents: -200 },
      { created_at: '2025-12-01 00:00:00', net_cents: 9999 },
    ];
    const out = bucketDailyTotals(rows, 2, 'UTC', now);
    expect(out[1]).toEqual({ day: '2026-01-15', orders: 2, total_cents: 300 });
  });
});
