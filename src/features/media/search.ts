// Admin media-library filename search.
//
// Pure so the page, the JSON picker API, and tests share one parse/escape
// rule. The term matches a substring of original_name (the filename the
// merchant uploaded under); LIKE wildcards in the term are escaped so a
// file literally named "50%_off.png" is findable.

// Local copy of products/filter's escapeLike: importing that module would
// drag its extensionless './stock' import into the Node-run integration
// scripts, which cannot resolve it. Keep the two in step.
function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** The `q` param as a search term, or null when absent/blank. Capped so a
 *  pathological query can't build a huge LIKE pattern. */
export function parseMediaSearch(params: URLSearchParams): string | null {
  const q = (params.get('q') ?? '').trim();
  return q ? q.slice(0, 100) : null;
}

/** Bound LIKE pattern for a parsed term (pair with ESCAPE '\'). */
export function mediaSearchPattern(term: string): string {
  return `%${escapeLike(term)}%`;
}

/** The `unused=1` filter flag (only media nothing references). */
export function parseMediaUnused(params: URLSearchParams): boolean {
  return params.get('unused') === '1';
}
