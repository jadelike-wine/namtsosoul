/**
 * Wrap a gallery position into `0..total-1`, so previous/next at either end
 * loops instead of dead-ending. Pure and shared by the lightbox script and its
 * unit tests.
 */
export function wrapImageIndex(index: number, delta: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const base = Number.isFinite(index) ? Math.trunc(index) : 0;
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return (((base + step) % total) + total) % total;
}
