/**
 * Pure helpers for the order confirmation page (audit ㉗): the waiting state
 * escalates instead of refreshing every 3s forever with no way out, and the
 * preparing state shows a concrete estimated ship window derived from the
 * same 2–5 business-day promise the page already makes in words.
 */

/** Attempts at the fast cadence before the page admits something is slow. */
export const WAIT_FAST_ATTEMPTS = 20; // 20 × 3s ≈ 1 minute
export const WAIT_FAST_SECONDS = 3;
export const WAIT_SLOW_SECONDS = 15;

/** Parse the ?wait= counter the meta-refresh carries; garbage restarts at 0. */
export function parseWaitAttempts(raw: string | null | undefined): number {
  if (!raw || !/^\d{1,4}$/.test(raw)) return 0;
  return Number(raw);
}

export interface WaitingRefresh {
  delaySeconds: number;
  /** True once fast polling has run ~a minute: show help, slow down. */
  escalated: boolean;
  nextAttempts: number;
}

export function waitingRefresh(attempts: number): WaitingRefresh {
  const safe = Number.isInteger(attempts) && attempts > 0 ? attempts : 0;
  const escalated = safe >= WAIT_FAST_ATTEMPTS;
  return {
    delaySeconds: escalated ? WAIT_SLOW_SECONDS : WAIT_FAST_SECONDS,
    escalated,
    nextAttempts: safe + 1,
  };
}

/**
 * Add business days (Mon–Fri, UTC) to a stored timestamp. Returns an ISO
 * instant at the same time of day, or null for a malformed timestamp —
 * never fabricate a date. Holidays are not modeled; the copy says
 * "estimated" for exactly that reason.
 */
export function addBusinessDays(value: string | null | undefined, days: number): string | null {
  if (!value || !Number.isInteger(days) || days < 0) return null;
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  let remaining = days;
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) remaining -= 1;
  }
  return d.toISOString();
}

/** Estimated ship window: the page's 2–5 business-day promise as dates. */
export function estimatedShipWindow(
  createdAt: string | null | undefined,
): { from: string; to: string } | null {
  const from = addBusinessDays(createdAt, 2);
  const to = addBusinessDays(createdAt, 5);
  return from && to ? { from, to } : null;
}
