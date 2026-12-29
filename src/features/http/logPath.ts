/**
 * Mask credential-bearing path segments before a pathname goes into a log.
 *
 * Token-addressed routes (`/order/<token>`, `/pay/<publicId>`) put the
 * credential IN the path, so logging the raw pathname (rate-limit and
 * request-timing events do) writes a working order/payment link into
 * Workers Logs. UUID and long hex/base64url segments (deliverable ids,
 * export keys) get the same treatment. Ordinary slugs — lowercase words
 * joined by hyphens — pass through untouched so logs stay useful.
 * Query strings are never part of the input: callers pass pathname only.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LONG_HEX = /^[0-9a-f]{32,}$/i;
const LONG_TOKEN = /^[A-Za-z0-9_-]{40,}$/;
/** Routes whose next segment is a credential, whatever its shape. */
const TOKEN_PARENTS = new Set(['order', 'pay']);

export function maskLogPath(pathname: string): string {
  const segments = pathname.split('/');
  return segments
    .map((segment, index) => {
      if (!segment) return segment;
      const parent = segments[index - 1]?.toLowerCase();
      if (parent && TOKEN_PARENTS.has(parent)) return '[redacted]';
      if (UUID.test(segment) || LONG_HEX.test(segment)) return '[redacted]';
      // Long opaque tokens mix cases/digits; a 40+ char slug of plain
      // lowercase words is a product name, not a credential.
      if (LONG_TOKEN.test(segment) && /[A-Z]/.test(segment) && /[0-9]/.test(segment)) {
        return '[redacted]';
      }
      return segment;
    })
    .join('/');
}
