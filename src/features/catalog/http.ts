/**
 * Shared response helpers for the public catalog API. CORS is open (it's
 * read-only public data) so browser-based agents/tools can fetch it cross-origin.
 */
export const CATALOG_API_VERSION = 1;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
} as const;

/**
 * JSON response with open CORS, pretty-printed for human + agent readability.
 * Every object response carries the API version so clients can detect a
 * future breaking shape change without guessing from field presence.
 */
export function catalogJson(data: unknown, status = 200): Response {
  const body =
    data !== null && typeof data === 'object' && !Array.isArray(data)
      ? { api_version: CATALOG_API_VERSION, ...data }
      : data;
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS },
  });
}

/** CORS preflight (OPTIONS). */
export function catalogPreflight(): Response {
  return new Response(null, { status: 204, headers: CORS });
}
