import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CHECKPOINT_VERSION,
  createdUnpublished,
  createdUnpublishedGid,
  isSettled,
  loadCheckpoint,
  openRunStore,
  saveCheckpoint,
} from '../../tools/shopify-migrate/checkpoint.ts';

/**
 * The checkpoint is what makes a run resumable, so what counts as "done" in
 * it decides what a re-run sends. These tests pin the behaviours reviews found
 * missing: a FAILED write used to be skipped forever (any entry at all counted
 * as done), a dry run used to write its markers into the same file so the real
 * run after it skipped everything the dry run had listed, and a file written by
 * an older CLI — which could record a failed write as `done` — used to be
 * trusted like a current one.
 */

const STORE = 'your-store.myshopify.com';

function tempCheckpoint() {
  const dir = mkdtempSync(join(tmpdir(), 'minshop-migrate-checkpoint.'));
  return { dir, path: join(dir, '.shopify-migration-checkpoint.json') };
}

describe('isSettled — what must not be sent again', () => {
  it('a recorded success', () => {
    expect(isSettled('done')).toBe(true);
    expect(isSettled('gid://shopify/Collection/1048')).toBe(true);
    expect(isSettled('gid://shopify/Page/77')).toBe(true);
    expect(isSettled('gid://shopify/Mock/3')).toBe(true);
  });

  it('NOT a recorded failure — those are retried', () => {
    expect(isSettled('ERROR: Invalid metafield type')).toBe(false);
    expect(isSettled('ERROR')).toBe(false);
    expect(isSettled('MISSING-TARGET')).toBe(false);
    expect(isSettled('UNSUPPORTED-RESOURCE')).toBe(false);
  });

  it('NOT a dry-run marker, including the fake GIDs older dry runs wrote', () => {
    // A checkpoint left by a `--dry-run` before this was fixed must not make
    // the next real run skip those rows.
    expect(isSettled('dry-run')).toBe(false);
    expect(isSettled('gid://shopify/Collection/dry-run-3')).toBe(false);
    expect(isSettled('gid://shopify/Order/dry-run-ord_1')).toBe(false);
    expect(isSettled('gid://shopify/Page/dry-run-pg_1')).toBe(false);
    expect(isSettled('gid://shopify/Customer/dry-run')).toBe(false);
  });

  it('NOT an absent or unrecognised entry', () => {
    expect(isSettled(undefined)).toBe(false);
    expect(isSettled('')).toBe(false);
    expect(isSettled('something else entirely')).toBe(false);
  });

  it('NOT a collection that exists but is not published — customers cannot see it', () => {
    expect(isSettled('CREATED_UNPUBLISHED gid://shopify/Collection/31')).toBe(false);
    expect(isSettled('CREATED_UNPUBLISHED gid://shopify/Collection/31 not published: taken')).toBe(false);
  });
});

describe('a collection that is created but not published', () => {
  it('is recorded with its GID, so the next run publishes it instead of creating a second one', () => {
    expect(createdUnpublished('gid://shopify/Collection/31')).toBe('CREATED_UNPUBLISHED gid://shopify/Collection/31');
    expect(createdUnpublishedGid(createdUnpublished('gid://shopify/Collection/31'))).toBe('gid://shopify/Collection/31');
  });

  it('keeps the GID even when the note after it contains spaces', () => {
    const record = createdUnpublished('gid://shopify/Collection/31', 'not published: publication does not exist');

    expect(createdUnpublishedGid(record)).toBe('gid://shopify/Collection/31');
    expect(record).toContain('not published: publication does not exist');
  });

  it('is recognised only by its prefix and a real GID', () => {
    expect(createdUnpublishedGid('gid://shopify/Collection/31')).toBeNull();
    expect(createdUnpublishedGid('CREATED_UNPUBLISHED not-a-gid')).toBeNull();
    expect(createdUnpublishedGid('ERROR: CREATED_UNPUBLISHED gid://shopify/Collection/31')).toBeNull();
    expect(createdUnpublishedGid(undefined)).toBeNull();
  });
});

describe('openRunStore', () => {
  it('a dry run writes NO checkpoint file', () => {
    const { dir, path } = tempCheckpoint();
    try {
      const store = openRunStore(path, STORE, true);
      store.cp.pages['pg_1'] = 'dry-run';
      store.save();

      expect(existsSync(path)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a dry run leaves an existing checkpoint byte-for-byte unchanged', () => {
    const { dir, path } = tempCheckpoint();
    try {
      saveCheckpoint(path, { ...loadCheckpoint(path, STORE), pages: { pg_1: 'gid://shopify/Page/1' } });
      const before = readFileSync(path, 'utf8');

      // A dry run after a partial real run: it reads what landed, adds nothing.
      const store = openRunStore(path, STORE, true);
      expect(isSettled(store.cp.pages['pg_1'])).toBe(true);
      store.cp.pages['pg_2'] = 'gid://shopify/Page/dry-run-pg_2';
      store.cp.lastRun = '2000-01-01T00:00:00.000Z';
      store.save();

      expect(readFileSync(path, 'utf8')).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a real run persists, and the next run reads it back', () => {
    const { dir, path } = tempCheckpoint();
    try {
      const store = openRunStore(path, STORE, false);
      store.cp.metafields['product-2-minshop.specs'] = 'done';
      store.save();

      expect(openRunStore(path, STORE, false).cp.metafields).toEqual({ 'product-2-minshop.specs': 'done' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a checkpoint written by an older CLI instead of trusting its `done`', () => {
    // Version 1 never read `userErrors`, so `done` in a file like this can be a
    // write that FAILED. The new CLI used to read such a file as current and
    // skip everything it called done.
    const { dir, path } = tempCheckpoint();
    try {
      writeFileSync(
        path,
        JSON.stringify({
          version: 1,
          storeDomain: STORE,
          products: {},
          variants: {},
          customers: { 'ada@example.com': 'done' },
          orders: {},
          collections: { 3: 'gid://shopify/Collection/31' },
          pages: { pg_1: 'done' },
          metafields: { 'product-2-minshop.specs': 'done' },
          redirects: { '/old': 'done' },
          lastRun: '2026-12-01T00:00:00.000Z',
        }),
      );

      let error;
      try {
        openRunStore(path, STORE, false);
      } catch (caught) {
        error = caught;
      }

      expect(error).toBeInstanceOf(Error);
      expect(error.message).toContain(`written by an older version of the migration CLI (format 1; this CLI writes ${CHECKPOINT_VERSION})`);
      expect(error.message).toContain('could record a write that FAILED as done');
      // What to do instead, and the one thing that can go wrong doing it.
      expect(error.message).toContain('Move it out of the package directory');
      expect(error.message).toContain('sending a create twice can duplicate it');
      expect(error.message).toContain('Metafields and customer consent are safe to send again');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a checkpoint with no version at all, the same way', () => {
    const { dir, path } = tempCheckpoint();
    try {
      writeFileSync(path, JSON.stringify({ storeDomain: STORE, pages: { a: 'done' } }));

      expect(() => openRunStore(path, STORE, false)).toThrow(/format unknown; this CLI writes 2/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses an older checkpoint in a dry run too: what it would "skip" is not known', () => {
    const { dir, path } = tempCheckpoint();
    try {
      writeFileSync(path, JSON.stringify({ version: 1, storeDomain: STORE, pages: { a: 'done' } }));

      expect(() => openRunStore(path, STORE, true)).toThrow(/written by an older version/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads a current checkpoint that predates a map as that map being empty', () => {
    const { dir, path } = tempCheckpoint();
    try {
      writeFileSync(path, JSON.stringify({ version: CHECKPOINT_VERSION, storeDomain: STORE, pages: { a: 'done' } }));

      const { cp } = openRunStore(path, STORE, false);

      expect(cp.pages).toEqual({ a: 'done' });
      expect(cp.metafields).toEqual({});
      expect(cp.collections).toEqual({});
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes the version it will accept, so its own files are read back', () => {
    expect(CHECKPOINT_VERSION).toBe(2);
    const { dir, path } = tempCheckpoint();
    try {
      saveCheckpoint(path, loadCheckpoint(path, STORE));

      expect(JSON.parse(readFileSync(path, 'utf8')).version).toBe(CHECKPOINT_VERSION);
      expect(() => loadCheckpoint(path, STORE)).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a checkpoint made for another store', () => {
    const { dir, path } = tempCheckpoint();
    try {
      saveCheckpoint(path, loadCheckpoint(path, STORE));

      expect(() => openRunStore(path, 'other-store.myshopify.com', false)).toThrow(
        /Checkpoint was made for "your-store.myshopify.com"/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
