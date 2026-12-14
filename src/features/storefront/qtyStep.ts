/**
 * Quantity arithmetic for the product page's − / + stepper.
 *
 * The order is load-bearing: a step is applied FIRST and the result is clamped
 * SECOND. Clamping the current value and then adding lets the ends escape by one
 * (1 − 1 = 0, 99 + 1 = 100), which the browser then rejects on submit — the
 * shopper sees a dead button instead of a button that does nothing at the limit.
 *
 * Pure and shared by the control's client script and its unit tests.
 */
export function clampQuantity(value: unknown, min = 1, max = 99): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

/** Apply one step of `delta` from `current`, then clamp into [min, max]. */
export function stepQuantity(current: unknown, delta: number, min = 1, max = 99): number {
  const base = clampQuantity(current, min, max);
  return clampQuantity(base + delta, min, max);
}
