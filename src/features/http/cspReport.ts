import { maskLogPath } from './logPath';

/**
 * CSP violation report parsing for POST /api/csp-report.
 *
 * The report-only policy (securityHeaders.ts) only helps if violations
 * reach us; browsers deliver them in two shapes:
 *  - legacy report-uri: `application/csp-report`, body `{"csp-report": {...}}`
 *    with hyphenated keys (document-uri, blocked-uri, violated-directive…).
 *  - Reporting API: `application/reports+json`, an array of
 *    `{ type: "csp-violation", url, body: {...} }` with camelCase keys
 *    (documentURL, blockedURL, effectiveDirective…).
 *
 * This endpoint is unauthenticated by design (browsers send reports
 * without credentials), so parsing is whitelist-only: a fixed set of
 * fields is extracted, every value is length-capped and shape-checked,
 * URLs are reduced to host (blocked) or masked path (document) so token
 * URLs and query strings never reach the log, and nothing is echoed
 * back. The sink is Workers Logs only — no DB write, no business logic —
 * so abuse is bounded by the body cap, the per-request report cap, and
 * the middleware rate-limit bucket.
 */

export const CSP_REPORT_PATH = '/api/csp-report';
export const CSP_REPORT_MAX_BYTES = 16 * 1024;
export const CSP_REPORT_MAX_PER_REQUEST = 10;

export interface CspViolation {
  directive: string;
  blockedHost: string;
  documentPath: string;
  disposition: string;
}

const DIRECTIVE = /^[a-z][a-z0-9-]{0,63}$/;
const DISPOSITIONS = new Set(['enforce', 'report']);

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Host only; scheme keywords (inline/eval/data/blob) pass as-is. */
function blockedHost(raw: string): string {
  const value = raw.trim().slice(0, 512);
  if (!value) return '';
  if (/^(inline|eval|data|blob|wasm-eval|trusted-types-sink|trusted-types-policy)$/.test(value)) {
    return value;
  }
  try {
    return new URL(value).hostname.slice(0, 253);
  } catch {
    // Bare scheme like "data" variants or garbage: keep a short token only
    // if it is plainly a scheme/keyword, never arbitrary attacker text.
    return /^[a-z][a-z0-9+.-]{0,31}$/.test(value) ? value : 'invalid';
  }
}

function documentPath(raw: string): string {
  const value = raw.trim().slice(0, 1024);
  if (!value) return '';
  try {
    return maskLogPath(new URL(value).pathname).slice(0, 256);
  } catch {
    return '';
  }
}

function violation(fields: {
  directive: string;
  blocked: string;
  document: string;
  disposition: string;
}): CspViolation | null {
  const directive = fields.directive.trim().toLowerCase().split(/\s+/)[0] ?? '';
  if (!DIRECTIVE.test(directive)) return null;
  const disposition = fields.disposition.trim().toLowerCase();
  return {
    directive,
    blockedHost: blockedHost(fields.blocked),
    documentPath: documentPath(fields.document),
    disposition: DISPOSITIONS.has(disposition) ? disposition : 'report',
  };
}

/** Parse either report shape; unknown/garbage input yields []. */
export function parseCspReports(body: unknown): CspViolation[] {
  const out: CspViolation[] = [];
  const push = (v: CspViolation | null) => {
    if (v && out.length < CSP_REPORT_MAX_PER_REQUEST) out.push(v);
  };

  if (Array.isArray(body)) {
    for (const entry of body) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      if (e.type !== 'csp-violation') continue;
      const b = (e.body ?? {}) as Record<string, unknown>;
      push(
        violation({
          directive: str(b.effectiveDirective) || str(b.violatedDirective),
          blocked: str(b.blockedURL),
          document: str(b.documentURL) || str(e.url),
          disposition: str(b.disposition),
        }),
      );
    }
    return out;
  }

  if (body && typeof body === 'object') {
    const report = (body as Record<string, unknown>)['csp-report'];
    if (report && typeof report === 'object') {
      const r = report as Record<string, unknown>;
      push(
        violation({
          directive: str(r['effective-directive']) || str(r['violated-directive']),
          blocked: str(r['blocked-uri']),
          document: str(r['document-uri']),
          disposition: str(r.disposition),
        }),
      );
    }
  }
  return out;
}
