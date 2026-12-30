import { maskLogPath } from './logPath';

/**
 * Structured audit line for successful admin mutations (audit ⑱ remainder).
 *
 * There is no audit-log table and password mode has no per-operator
 * identity, so until that L2/L3 work lands the cheapest accountability
 * record is one JSON line per successful `/api/admin/*` mutation in
 * Workers Logs: what changed (method + masked path), how it ended
 * (status), the request_id the response also carries, and — only when
 * Cloudflare Access verified one — the actor email. Password-mode and
 * local-dev requests log no actor rather than a fabricated one.
 *
 * Only successes log: gate rejections (401/403) and validation failures
 * changed nothing, and logging them here would drown the mutation record
 * (rate-limit and auth events already have their own lines). Query
 * strings and bodies never enter the line — form payloads can carry
 * secrets, and the path alone identifies the mutated resource.
 */
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** A verified Access email; anything with whitespace/control characters
 *  is not one, so it is dropped instead of written to the log. */
const SAFE_ACTOR = /^[^\s\x00-\x1f\x7f]{3,254}$/;

export interface AdminMutationLogInput {
  method: string;
  pathname: string;
  status: number;
  requestId?: string;
  actor?: string;
}

export function adminMutationLog(
  input: AdminMutationLogInput,
): Record<string, string | number> | null {
  const { pathname, status } = input;
  if (pathname !== '/api/admin' && !pathname.startsWith('/api/admin/')) return null;
  const method = input.method.toUpperCase();
  if (!MUTATION_METHODS.has(method)) return null;
  if (!Number.isInteger(status) || status < 100 || status >= 400) return null;

  const line: Record<string, string | number> = {
    event: 'admin_mutation',
    method,
    path: maskLogPath(pathname),
    status,
  };
  if (input.requestId) line.request_id = input.requestId;
  const actor = input.actor?.trim();
  if (actor && SAFE_ACTOR.test(actor)) line.actor = actor;
  return line;
}
