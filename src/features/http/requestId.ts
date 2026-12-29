/**
 * Per-request correlation id (observability audit remainder): every
 * response carries `x-request-id`, and middleware's structured logs
 * include the same value, so a shopper/operator report can be matched
 * to Workers Logs without guessing by timestamp.
 *
 * An incoming id is honoured only when it is a short, log-safe token —
 * anything else (oversized, whitespace, control characters) is replaced
 * so a caller cannot inject log lines or unbounded header values.
 */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

export function resolveRequestId(
  incoming: string | null | undefined,
  generate: () => string = () => crypto.randomUUID(),
): string {
  const candidate = incoming?.trim();
  return candidate && SAFE_REQUEST_ID.test(candidate) ? candidate : generate();
}
