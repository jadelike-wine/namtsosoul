/**
 * The metafields phase of the migration CLI.
 *
 * Request shape matters here: Shopify's `metafieldsSet` takes ONE argument, a
 * list of `MetafieldsSetInput`, with `ownerId` INSIDE each input next to its
 * namespace/key/type/value. Every response's `userErrors` is read: a failed
 * set is recorded as `ERROR: …`, never as done, and — because the checkpoint
 * skip rule is `isSettled` — the next run retries it.
 *
 * Shape checked 2026-12-13 against the Admin GraphQL reference for
 * mutations/metafieldsSet (max 25 metafields per call; this sends one).
 */

import { METAFIELDS_SET_MUTATION, PRODUCT_BY_IDENTIFIER_QUERY } from './operations.ts';
import { isSettled } from './checkpoint.ts';
import { userErrorsOf, type PhaseDeps, type PhaseResult } from './phases.ts';

/** One entry of metafields.json (see features/shopify mapping.ts). */
export interface ExportMetafield {
  kind: string;
  source_id: number;
  /** Products target by handle; other resources carry a row id only. */
  target: { handle: string } | { id: number };
  namespace: string;
  key: string;
  value: unknown;
}

/**
 * The checkpoint key for one export row. Lives here so the phase runner and
 * any tooling that reports on the checkpoint agree on the format.
 */
export function metafieldCheckpointKey(m: ExportMetafield): string {
  return `${m.kind}-${m.source_id}-${m.namespace}.${m.key}`;
}

/**
 * The Shopify metafield `type` for one export value.
 *
 * The three minshop product-content fields have known types (migration 0045):
 * the short intro is plain text, the spec rows are JSON, and the design story
 * is Markdown. Everything else comes from the store's own product_metafields
 * table, whose declared type is not exported — the value's shape is the best
 * available inference (objects/arrays are JSON, multi-line strings are
 * multi-line text, everything else a single-line text field).
 */
export function metafieldType(namespace: string, key: string, value: unknown): string {
  if (namespace === 'minshop') {
    if (key === 'specs') return 'json';
    if (key === 'design_story') return 'multi_line_text_field';
    return 'single_line_text_field';
  }
  if (value !== null && typeof value === 'object') return 'json';
  if (typeof value === 'string' && value.includes('\n')) return 'multi_line_text_field';
  return 'single_line_text_field';
}

/**
 * One `MetafieldsSetInput`. `value` is a STRING on the wire: JSON-type
 * metafields receive the serialized JSON, text types receive the raw text —
 * double-stringifying a text value would migrate visible quote characters.
 */
export function metafieldsSetInput(
  m: ExportMetafield,
  ownerGid: string,
): { ownerId: string; namespace: string; key: string; type: string; value: string } {
  const type = metafieldType(m.namespace, m.key, m.value);
  return {
    ownerId: ownerGid,
    namespace: m.namespace,
    key: m.key,
    type,
    value: type === 'json' ? JSON.stringify(m.value) : String(m.value),
  };
}

/**
 * Apply every export metafield through metafieldsSet. Failures are recorded
 * (`ERROR: …`) and counted, never marked done.
 */
export async function runMetafieldsPhase(deps: PhaseDeps<ExportMetafield>): Promise<PhaseResult> {
  const log = deps.log ?? (() => undefined);
  const result: PhaseResult = { total: deps.rows.length, applied: 0, failed: 0, pending: 0, skipped: 0 };
  // One product's content metafields all resolve to the same GID; a run-level
  // cache keeps the (rate-limited) lookup to once per handle.
  const gidByHandle = new Map<string, string | null>();

  for (const m of deps.rows) {
    const key = metafieldCheckpointKey(m);
    // Covers `done`, and also an ERROR / MISSING-TARGET record from an earlier
    // run — those are retried, not skipped.
    if (isSettled(deps.checkpoint[key])) {
      result.skipped++;
      continue;
    }
    // Only products can be addressed: the export gives them a handle, and every
    // other resource a row id that means nothing on the target store. Counted
    // as pending, not skipped — this value is NOT migrated — and said out loud
    // on every run. (Nothing in the admin writes such a row today; the
    // metafield table is defined for more kinds than the store uses.)
    if (m.kind !== 'product' || !('handle' in m.target)) {
      if (!deps.dryRun) deps.checkpoint[key] = 'UNSUPPORTED-RESOURCE';
      log(
        `warning: ${m.kind} metafield ${m.namespace}.${m.key} cannot be addressed from this export ` +
          '(only products can) — NOT migrated by this CLI; set it by hand from metafields.json.',
      );
      result.pending++;
      continue;
    }
    if (deps.dryRun) {
      log(`[dry-run] metafieldsSet ${key}`);
      result.applied++;
      continue;
    }

    const handle = m.target.handle;
    if (!gidByHandle.has(handle)) {
      const found = (await deps.graphql(PRODUCT_BY_IDENTIFIER_QUERY, {
        identifier: { handle },
      })) as { productByIdentifier?: { id: string } | null };
      gidByHandle.set(handle, found.productByIdentifier?.id ?? null);
    }
    const owner = gidByHandle.get(handle) ?? null;
    if (!owner) {
      // Not settled, and not migrated: the product is probably not imported
      // yet. The next run looks again.
      deps.checkpoint[key] = 'MISSING-TARGET';
      deps.save?.();
      log(`warning: product handle "${handle}" not found — metafield ${m.namespace}.${m.key} NOT set (retried next run)`);
      result.pending++;
      continue;
    }

    const res = await deps.graphql(METAFIELDS_SET_MUTATION, {
      metafields: [metafieldsSetInput(m, owner)],
    });
    const errors = userErrorsOf(res, 'metafieldsSet');
    if (errors.length > 0) {
      // NOT done: a failed set must be retried by the next run, and the
      // operator must see it in the run summary rather than lose the field.
      deps.checkpoint[key] = `ERROR: ${errors.join('; ')}`;
      result.failed++;
      deps.save?.();
      log(`metafield ${key}: ${errors.join('; ')} (recorded; the next run retries)`);
      continue;
    }
    deps.checkpoint[key] = 'done';
    result.applied++;
    deps.save?.();
    if (result.applied % 20 === 0) log(`metafields: ${result.applied} set`);
  }
  return result;
}
