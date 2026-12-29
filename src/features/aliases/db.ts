/**
 * URL aliases: old storefront paths that must keep working after a slug
 * rename or a delete. Rows live in `url_aliases` (migration 0001, originally
 * recorded for the Shopify redirect export); the storefront routes consult
 * them before answering 404 and answer 301 instead.
 *
 * Invariants maintained by recordUrlAlias, so resolution is one hop in
 * practice and can never cycle:
 * - chain convergence: A→B then B→C rewrites A→C (no redirect chains);
 * - rename-back: A→B then B→A drops the stale A→B row;
 * - live slug wins: any alias whose old_url is the new live URL is dropped,
 *   and a reused slug's newest rename replaces the previous owner's alias.
 */

export interface UrlAliasInput {
  resource_kind: string;
  resource_id: number | null;
  old_url: string;
  new_url: string;
}

/** Same-site relative path only — never protocol-relative or backslashed. */
export function isSafeRedirectPath(path: string): boolean {
  return (
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !path.includes('\\') &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u001f\u007f]/.test(path)
  );
}

function normalizePath(path: string): string {
  const trimmed = path.trim();
  if (trimmed.length > 1 && trimmed.endsWith('/')) return trimmed.slice(0, -1);
  return trimmed;
}

/**
 * Record a slug/URL change so the old path 301s to the new one. Callers wrap
 * in try/catch: a missing alias table must never break the mutation.
 */
export async function recordUrlAlias(db: D1Database, alias: UrlAliasInput): Promise<void> {
  const oldUrl = normalizePath(alias.old_url);
  const newUrl = normalizePath(alias.new_url);
  if (!oldUrl || !newUrl || oldUrl === newUrl) return;
  if (!isSafeRedirectPath(oldUrl) || !isSafeRedirectPath(newUrl)) return;
  await db.batch([
    // The new URL is live now: an alias claiming it as its old path is stale
    // (rename-back, or a slug reused after its previous owner moved away).
    db.prepare('DELETE FROM url_aliases WHERE old_url = ?').bind(newUrl),
    // Chain convergence: anything that pointed at the old URL now points
    // straight at the new one.
    db.prepare('UPDATE url_aliases SET new_url = ? WHERE new_url = ?').bind(newUrl, oldUrl),
    // One alias per old path: the newest rename of a reused slug wins.
    db.prepare('DELETE FROM url_aliases WHERE old_url = ?').bind(oldUrl),
    db
      .prepare(
        `INSERT INTO url_aliases (resource_kind, resource_id, old_url, new_url)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(alias.resource_kind, alias.resource_id, oldUrl, newUrl),
  ]);
}

/**
 * Resolve an old path to its current target, or null when no alias applies.
 * Follows at most 5 hops with a visited set, so even hand-edited rows that
 * form a cycle terminate (and resolve to null rather than loop a browser).
 * Absolute/external targets are left to the Shopify export, not served here.
 */
export async function resolveUrlAlias(db: D1Database, path: string): Promise<string | null> {
  let current = normalizePath(path);
  if (!isSafeRedirectPath(current)) return null;
  const visited = new Set<string>([current]);
  for (let hop = 0; hop < 5; hop += 1) {
    const row = await db
      .prepare('SELECT new_url FROM url_aliases WHERE old_url = ? ORDER BY id DESC LIMIT 1')
      .bind(current)
      .first<{ new_url: string }>();
    if (!row) return hop === 0 ? null : current;
    const next = normalizePath(row.new_url);
    if (!isSafeRedirectPath(next) || visited.has(next)) return null;
    visited.add(next);
    current = next;
  }
  return null;
}
