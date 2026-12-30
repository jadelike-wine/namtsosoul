import type { APIRoute } from 'astro';
import {
  CSP_REPORT_MAX_BYTES,
  parseCspReports,
} from '../../features/http/cspReport';

export const prerender = false;

/**
 * POST /api/csp-report — sink for report-only CSP violations
 * (see features/http/cspReport.ts). Browsers send these unauthenticated;
 * the response is always 204 with no echo, oversized or malformed bodies
 * are dropped silently, and the only effect is a structured log line per
 * whitelisted violation. Rate limiting rides the middleware search bucket.
 */
export const POST: APIRoute = async ({ request, locals }) => {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > CSP_REPORT_MAX_BYTES) return new Response(null, { status: 204 });
  let text: string;
  try {
    text = await request.text();
  } catch {
    return new Response(null, { status: 204 });
  }
  if (text.length > CSP_REPORT_MAX_BYTES) return new Response(null, { status: 204 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 204 });
  }
  for (const v of parseCspReports(body)) {
    console.warn(
      JSON.stringify({
        event: 'csp_violation',
        directive: v.directive,
        blocked_host: v.blockedHost,
        document_path: v.documentPath,
        disposition: v.disposition,
        request_id: locals.requestId,
      }),
    );
  }
  return new Response(null, { status: 204 });
};
