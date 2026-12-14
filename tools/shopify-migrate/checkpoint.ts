/**
 * The checkpoint: what has actually landed on Shopify, so a re-run skips it.
 *
 * Its whole value is that "recorded" means "done". Three things can break
 * that, and each is fixed here rather than in the phases:
 *
 *   - a FAILED write was recorded too (`ERROR: …`) and then skipped forever,
 *     because the phases asked "is there an entry?" instead of "did it land?";
 *   - `--dry-run` wrote `dry-run` markers through this same file, so the dry
 *     run the docs recommend before a real one made the real run skip
 *     everything the dry run had listed;
 *   - a file written by an OLDER version of this CLI can hold `done` for a
 *     write that failed (that version never read `userErrors`). Such a file
 *     cannot say what still needs migrating, so it is refused, not trusted.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Bumped whenever what an entry MEANS changes. A file with another version was
 * written by a CLI whose entries meant something else — version 1 could say
 * `done` for a failed write — so it is refused instead of read as current.
 */
export const CHECKPOINT_VERSION = 2;

/**
 * The store domain a `--mock` run records its checkpoint under.
 *
 * It is a constant on purpose: `--mock` must never read SHOPIFY_STORE_DOMAIN.
 * A mock run keyed to the real domain writes `gid://shopify/Mock/…` values into
 * the file, `isSettled` accepts them, and the next LIVE run then skips every
 * item and reports a complete migration that never happened.
 */
export const MOCK_STORE_DOMAIN = 'mock-store.myshopify.com';

export interface Checkpoint {
  version: number;
  storeDomain: string;
  /** source public id / handle → Shopify GID */
  products: Record<string, string>;
  variants: Record<string, string>;
  customers: Record<string, string>;
  orders: Record<string, string>;
  collections: Record<string, string>;
  pages: Record<string, string>;
  metafields: Record<string, string>;
  redirects: Record<string, string>;
  /** When this file was last written. Informational only: nothing reads it. */
  lastRun: string;
}

function emptyCheckpoint(storeDomain: string): Checkpoint {
  return {
    version: CHECKPOINT_VERSION,
    storeDomain,
    products: {},
    variants: {},
    customers: {},
    orders: {},
    collections: {},
    pages: {},
    metafields: {},
    redirects: {},
    lastRun: new Date().toISOString(),
  };
}

/**
 * Whether a checkpoint entry records something that ACTUALLY LANDED on
 * Shopify, and so must not be sent again.
 *
 * Deliberately an allow-list. Everything else means "not done", and the next
 * run retries it: an `ERROR: …` record, a MISSING-TARGET or
 * UNSUPPORTED-RESOURCE skip, a collection that is created but not published
 * (`CREATED_UNPUBLISHED …`), the `dry-run` markers this CLI used to write
 * (including the fake `…/dry-run-<key>` GIDs), or anything unrecognized.
 * Asking only "is there an entry?" is how a failed write used to be skipped
 * forever. Erring towards "send it again" re-sends only writes that never
 * recorded a success: metafieldsSet — the only write repeated field by field —
 * is an upsert, and a create mutation is sent again only after a run died
 * between Shopify committing it and the checkpoint being saved. Whatever
 * Shopify answers to that repeat is recorded verbatim, so the operator sees it
 * rather than a silently skipped record.
 */
export function isSettled(value: string | undefined): boolean {
  if (value === 'done') return true;
  return typeof value === 'string' && value.startsWith('gid://shopify/') && !value.includes('/dry-run');
}

/**
 * A checkpoint made by `--mock` (or otherwise holding mock GIDs) must never be
 * trusted for a real store. `isSettled` accepts mock GIDs so that a re-run of
 * `--mock` skips what it already answered; this guard keeps that convenience
 * from leaking into a live run.
 */
function assertNoMockGids(cp: Checkpoint, storeDomain: string): void {
  if (storeDomain === MOCK_STORE_DOMAIN) return;
  for (const [phase, entries] of Object.entries(cp)) {
    if (phase === 'version' || phase === 'storeDomain' || phase === 'lastRun') continue;
    const mock = Object.entries(entries as Record<string, string>).filter(([, value]) => value.includes('gid://shopify/Mock/'));
    if (mock.length > 0) {
      throw new Error(
        `This checkpoint was written by a --mock run (it holds ${mock.length} mock GID(s), e.g. "${mock[0][0]}" -> "${mock[0][1]}"), ` +
          `but the current store is "${storeDomain}". A mock run records nothing on a real store, so these ` +
          'entries cannot mean "done" here. Use a separate package directory for mock runs (or move this ' +
          'file out) and run again — the real store will be migrated from scratch.',
      );
    }
  }
}

const CREATED_UNPUBLISHED_PREFIX = 'CREATED_UNPUBLISHED ';

/**
 * A collection that exists on Shopify but is not (confirmed) published, with
 * `note` saying why it was left that way. Not settled: the next run publishes
 * THAT collection instead of creating a second one.
 */
export function createdUnpublished(gid: string, note = ''): string {
  return `${CREATED_UNPUBLISHED_PREFIX}${gid}${note ? ` ${note}` : ''}`;
}

/** The GID of a {@link createdUnpublished} record, or null for any other value. */
export function createdUnpublishedGid(value: string | undefined): string | null {
  if (typeof value !== 'string' || !value.startsWith(CREATED_UNPUBLISHED_PREFIX)) return null;
  // The note follows the GID after a space; a GID itself never contains one.
  const gid = value.slice(CREATED_UNPUBLISHED_PREFIX.length).split(' ')[0];
  return gid.startsWith('gid://shopify/') ? gid : null;
}

/** Why a checkpoint from another CLI version is not used, and what to do instead. */
export function legacyCheckpointMessage(found: unknown): string {
  return [
    `This checkpoint file was written by an older version of the migration CLI ` +
      `(format ${String(found ?? 'unknown')}; this CLI writes ${CHECKPOINT_VERSION}).`,
    'That version could record a write that FAILED as done, so the file cannot say what still needs ' +
      'migrating — it will not be used.',
    'Move it out of the package directory and run again. Keep the file: it records what that run created.',
    'Before running the pages, redirects and collections phases again, look on the store for what the old ' +
      'run already created — sending a create twice can duplicate it. Metafields and customer consent are ' +
      'safe to send again.',
  ].join('\n');
}

export function loadCheckpoint(path: string, storeDomain: string): Checkpoint {
  if (!existsSync(path)) return emptyCheckpoint(storeDomain);
  let saved: Partial<Checkpoint>;
  try {
    saved = JSON.parse(readFileSync(path, 'utf8')) as Partial<Checkpoint>;
  } catch {
    // Never treat an unreadable file as "no progress": that would resend
    // every create (pages, redirects, collections) and duplicate them.
    throw new Error(
      `Checkpoint ${path} is not valid JSON. It was probably truncated while being written (an old ` +
        'version of this CLI wrote it in place). Do not delete it yet: inspect it, then move it aside ' +
        'and check the store for what the last run already created before running again.',
    );
  }
  if (saved.version !== CHECKPOINT_VERSION) {
    throw new Error(legacyCheckpointMessage(saved.version));
  }
  if (saved.storeDomain !== storeDomain) {
    throw new Error(
      `Checkpoint was made for "${saved.storeDomain}" but the current store is "${storeDomain}". ` +
        'Delete the checkpoint or use a separate directory — migrating two stores through one ' +
        'checkpoint would cross-wire their IDs.',
    );
  }
  // An older checkpoint file may predate a map; it is simply empty.
  const cp = { ...emptyCheckpoint(storeDomain), ...saved, storeDomain };
  assertNoMockGids(cp, storeDomain);
  return cp;
}

export function saveCheckpoint(path: string, cp: Checkpoint): void {
  mkdirSync(dirname(path), { recursive: true });
  cp.lastRun = new Date().toISOString();
  // Write-then-rename: a crash mid-write leaves the previous checkpoint intact
  // instead of truncating the file and (worse) losing the record of writes that
  // already landed on Shopify. rename is atomic within one directory.
  const temp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(cp, null, 2));
    renameSync(temp, path);
  } catch (err) {
    try {
      unlinkSync(temp);
    } catch {
      /* the temp file may not exist */
    }
    throw err;
  }
}

/** The checkpoint for one run, plus the only way a phase may persist it. */
export interface RunStore {
  cp: Checkpoint;
  /** Write progress to disk. Records NOTHING during a dry run. */
  save: () => void;
}

export function openRunStore(path: string, storeDomain: string, dryRun: boolean): RunStore {
  const cp = loadCheckpoint(path, storeDomain);
  return {
    cp,
    // A dry run shows what WOULD be sent. Persisting that as progress is how a
    // dry run used to make the real run after it skip everything.
    save: dryRun ? () => undefined : () => saveCheckpoint(path, cp),
  };
}
