import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { API_VERSION } from '../../tools/shopify-migrate/client.ts';

// Deliberately .mjs, not .ts: it spawns the real CLI, and
// tsconfig.compilerOptions.types is pinned to the Cloudflare types so node
// builtins have no declarations (same reason as boundary.test.mjs).

/**
 * The CLI as an operator runs it, against an unzipped package.
 *
 * The unit tests drive each phase with a scripted client; this boots the real
 * entry point — arguments, checkpoint file, phase loop — because the two
 * failures a review found lived THERE, in how the phases and the checkpoint
 * file were wired together: a dry run wrote progress into the file the real
 * run then trusted, and a failed write was skipped on re-run.
 *
 * `--mock` answers locally, so nothing here reaches a store or needs a token.
 * That is also its limit: it shows the CLI's own plumbing, not that Shopify
 * accepts the requests.
 */

const run = promisify(execFile);
const CLI = 'tools/shopify-migrate/index.ts';
const CHECKPOINT = '.shopify-migration-checkpoint.json';
/** Every runnable phase. The orders phase is covered separately below. */
const RUNNABLE = 'products,collections,customers,pages,metafields,redirects';
const PACKAGE_FILES = [
  'products.csv',
  'collections.json',
  'customers.csv',
  'pages.json',
  'metafields.json',
  'redirects.csv',
  'orders.jsonl',
];

let dir;

/** Run the CLI against an unzipped package directory; never throws on a non-zero exit. */
async function cli(packageDir, args, extraEnv = {}) {
  // The mock's fault injection is opt-in per call: a stray variable in the
  // shell running the tests must not fail the other tests.
  const env = { ...process.env };
  delete env.SHOPIFY_MOCK_FAIL_AFTER;
  try {
    const { stdout } = await run('node', ['--experimental-strip-types', CLI, '--dir', packageDir, ...args], {
      env: { ...env, ...extraEnv },
    });
    return { code: 0, stdout };
  } catch (error) {
    return { code: error.code, stdout: error.stdout ?? '', stderr: error.stderr ?? '' };
  }
}

const checkpoint = (packageDir = dir) => JSON.parse(readFileSync(join(packageDir, CHECKPOINT), 'utf8'));

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'minshop-migrate-cli.'));
  // A minimal export package: one record of each runnable kind.
  writeFileSync(
    join(dir, 'products.csv'),
    'Title,URL handle,Description\nTee,tee,A shirt.\n',
  );
  writeFileSync(
    join(dir, 'collections.json'),
    JSON.stringify({
      collections: [{ source_id: 3, handle: 'tees', title: 'Tees', parent_id: null, product_handles: ['tee'] }],
    }),
  );
  // The official customer header's consent columns, which the customers phase reads by name.
  writeFileSync(
    join(dir, 'customers.csv'),
    'Email,Accepts Email Marketing,Accepts SMS Marketing\nada@example.com,yes,no\n',
  );
  writeFileSync(
    join(dir, 'pages.json'),
    JSON.stringify({
      pages: [
        {
          source_public_id: 'pg_1',
          handle: 'shipping',
          title: 'Shipping',
          body_html: '<p>Ship</p>',
          published: true,
          source_updated_at: '2026-12-01T00:00:00Z',
        },
      ],
    }),
  );
  writeFileSync(
    join(dir, 'metafields.json'),
    JSON.stringify({
      metafields: [
        {
          kind: 'product',
          source_id: 1,
          target: { handle: 'tee' },
          namespace: 'minshop',
          key: 'short_description',
          value: 'A shirt.',
        },
      ],
    }),
  );
  writeFileSync(join(dir, 'redirects.csv'), 'Redirect from,Redirect to\n/products/old,/products/new\n');
  writeFileSync(join(dir, 'orders.jsonl'), '{"order_public_id":"ord_1"}\n');
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('shopify-migrate, run as an operator runs it', () => {
  it('names the pinned API version and the phases', async () => {
    const result = await cli(dir, ['--mock', '--dry-run', '--phase', 'metafields']);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain(`Admin API ${API_VERSION} phases: metafields`);
  });

  it('a dry run sends nothing and writes no checkpoint file', async () => {
    const result = await cli(dir, ['--mock', '--dry-run', '--phase', RUNNABLE]);

    expect(result.code).toBe(0);
    for (const line of [
      '[dry-run] collectionCreate tees (1 product(s)), then publish it to the Online Store',
      '[dry-run] marketing consent ada@example.com (email)',
      '[dry-run] pageCreate shipping',
      '[dry-run] metafieldsSet product-1-minshop.short_description',
      '[dry-run] urlRedirectCreate /products/old -> /products/new',
    ]) {
      expect(result.stdout).toContain(line);
    }
    expect(result.stdout).toContain('DRY RUN: nothing was sent and nothing was recorded.');
    expect(existsSync(join(dir, CHECKPOINT))).toBe(false);
  });

  it('so the real run after it sends EVERYTHING the dry run listed', async () => {
    const result = await cli(dir, ['--mock', '--phase', RUNNABLE]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain(`Shopify serves Admin API ${API_VERSION} as expected.`);
    for (const phase of ['collections', 'customers', 'pages', 'metafields', 'redirects']) {
      expect(result.stdout).toContain(`${phase}: 1 total (1 applied, 0 failed, 0 pending, 0 skipped).`);
    }
    // A collection counts as applied only once it was published to the Online
    // Store and read back as published.
    expect(result.stdout).toContain('collections: publishing to the Online Store');
    const cp = checkpoint();
    expect(cp.collections).toEqual({ 3: expect.stringMatching(/^gid:\/\/shopify\//) });
    expect(cp.pages).toEqual({ pg_1: expect.stringMatching(/^gid:\/\/shopify\//) });
    expect(cp.metafields).toEqual({ 'product-1-minshop.short_description': 'done' });
    expect(cp.customers['ada@example.com']).toMatch(/^gid:\/\/shopify\//);
    expect(cp.redirects['/products/old']).toMatch(/^gid:\/\/shopify\//);
  }, 30000);

  it('a re-run skips all of it and sends nothing new', async () => {
    const result = await cli(dir, ['--mock', '--phase', RUNNABLE]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Done. Nothing failed and nothing is pending.');
    for (const phase of ['collections', 'customers', 'pages', 'metafields', 'redirects']) {
      expect(result.stdout).toContain(`${phase}: 1 total (0 applied, 0 failed, 0 pending, 1 skipped).`);
    }
  }, 30000);

  it('a dry run after a real run leaves the checkpoint exactly as it was', async () => {
    const before = readFileSync(join(dir, CHECKPOINT), 'utf8');

    const result = await cli(dir, ['--mock', '--dry-run', '--phase', RUNNABLE]);

    expect(result.code).toBe(0);
    // It still reports what is left to do: nothing.
    expect(result.stdout).toContain('metafields: 1 total (0 would be sent, 1 already done or nothing to do)');
    expect(readFileSync(join(dir, CHECKPOINT), 'utf8')).toBe(before);
  }, 30000);

  it('asking for the orders phase exits non-zero, says why, and still runs everything else', async () => {
    // A fresh package directory: every runnable phase has work to do again.
    const fresh = mkdtempSync(join(tmpdir(), 'minshop-migrate-cli-orders.'));
    try {
      for (const file of PACKAGE_FILES) {
        writeFileSync(join(fresh, file), readFileSync(join(dir, file)));
      }

const result = await cli(fresh, ['--mock', '--phase', `${RUNNABLE},orders`]);

      expect(result.code).toBe(1);
      expect(result.stdout).toContain('OrderCreateOrderInput has no totalShipping / totalDiscount / currencyCode');
      expect(result.stdout).toContain('no order was created');
      expect(result.stdout).toContain('1 phase(s) could not run: orders.');
      expect(result.stdout).toContain('the migration is NOT complete.');
      expect(result.stdout).not.toContain('Done.');
      // The rest of the run was not held hostage by it.
      expect(result.stdout).toContain('pages: 1 total (1 applied, 0 failed, 0 pending, 0 skipped).');
      expect(checkpoint(fresh).orders).toEqual({});
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  }, 30000);

  it('rejects a phase name that does not exist', async () => {
    const result = await cli(dir, ['--mock', '--phase', 'nope']);

    expect(result.code).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('unknown phase "nope"');
  });

  it('a run that dies mid-phase keeps what landed, and the re-run sends only the rest', async () => {
    // The mock answers the first pageCreate and fails the second the way a
    // dropped connection does.
    const fresh = mkdtempSync(join(tmpdir(), 'minshop-migrate-cli-crash.'));
    try {
      writeFileSync(
        join(fresh, 'pages.json'),
        JSON.stringify({
          pages: [1, 2, 3].map((n) => ({
            source_public_id: `pg_${n}`,
            handle: `p${n}`,
            title: `P${n}`,
            body_html: '<p>x</p>',
            published: true,
          })),
        }),
      );

      const died = await cli(fresh, ['--mock', '--phase', 'pages'], { SHOPIFY_MOCK_FAIL_AFTER: '1' });

      // Not a success — and not a silent loss either: the first page is on disk.
      expect(died.code).toBe(1);
      expect(died.stderr).toContain('simulated network failure');
      expect(died.stdout).not.toContain('Done.');
      expect(checkpoint(fresh).pages).toEqual({ pg_1: expect.stringMatching(/^gid:\/\/shopify\//) });

      const rerun = await cli(fresh, ['--mock', '--phase', 'pages']);

      expect(rerun.code).toBe(0);
      expect(rerun.stdout).toContain('pages: 3 total (2 applied, 0 failed, 0 pending, 1 skipped).');
      expect(Object.keys(checkpoint(fresh).pages).sort()).toEqual(['pg_1', 'pg_2', 'pg_3']);
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  }, 30000);

  it('says out loud that --since has no effect', async () => {
    const result = await cli(dir, ['--mock', '--since', '2026-01-01', '--phase', 'metafields']);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('--since has no effect');
  });

  it('stops on a package file that lacks a column a phase reads, instead of skipping every row', async () => {
    // Read as "", a missing column made every row "nothing to do", and the
    // summary then read like a store with nothing to migrate.
    const fresh = mkdtempSync(join(tmpdir(), 'minshop-migrate-cli-column.'));
    try {
      writeFileSync(join(fresh, 'customers.csv'), 'First Name,Last Name\nAda,Lovelace\n');

      const result = await cli(fresh, ['--mock', '--phase', 'customers']);

      expect(result.code).toBe(1);
      expect(`${result.stdout}${result.stderr}`).toContain('customers.csv has no "Email" column');
      expect(`${result.stdout}${result.stderr}`).not.toMatch(/customers: \d+ total/);
      expect(existsSync(join(fresh, CHECKPOINT))).toBe(false);
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  }, 30000);

  // The exit status is what an automation reads. It used to be 0 unless a phase
  // was unavailable, so a run in which some fields FAILED — or were never sent —
  // read as a finished migration.
  it('a metafields phase where Shopify refuses a field exits non-zero, and exits 0 once the cause is fixed', async () => {
    const fresh = mkdtempSync(join(tmpdir(), 'minshop-migrate-cli-refused.'));
    try {
      const metafields = (namespace) =>
        JSON.stringify({
          metafields: [
            { kind: 'product', source_id: 1, target: { handle: 'tee' }, namespace, key: 'short_description', value: 'A shirt.' },
          ],
        });
      // The mock store has no definition for this namespace, so it refuses the set.
      writeFileSync(join(fresh, 'metafields.json'), metafields('undefined-minshop'));

      const refused = await cli(fresh, ['--mock', '--phase', 'metafields']);

      expect(refused.code).toBe(1);
      expect(refused.stdout).toContain('metafields: 1 total (0 applied, 1 failed, 0 pending, 0 skipped). NOT complete');
      expect(refused.stdout).toContain('1 phase(s) are NOT complete: metafields.');
      expect(refused.stdout).toContain('the migration is NOT complete.');
      expect(refused.stdout).not.toContain('Done.');
      expect(checkpoint(fresh).metafields).toEqual({
        'product-1-undefined-minshop.short_description': 'ERROR: Definition does not exist for undefined-minshop.short_description',
      });

      // The definition is created; the same phase is now complete.
      writeFileSync(join(fresh, 'metafields.json'), metafields('minshop'));

      const complete = await cli(fresh, ['--mock', '--phase', 'metafields']);

      expect(complete.code).toBe(0);
      expect(complete.stdout).toContain('metafields: 1 total (1 applied, 0 failed, 0 pending, 0 skipped).');
      expect(complete.stdout).toContain('Done. Nothing failed and nothing is pending.');
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  }, 30000);

  it('a write that was refused and a write that could not be sent yet each make the run exit non-zero', async () => {
    const fresh = mkdtempSync(join(tmpdir(), 'minshop-migrate-cli-incomplete.'));
    try {
      // A collection whose product is not on the store (refused), and a
      // customer who is not on it either (not sent).
      const collections = (handle) =>
        JSON.stringify({
          collections: [{ source_id: 3, handle: 'tees', title: 'Tees', parent_id: null, product_handles: [handle] }],
        });
      const customers = (email) => `Email,Accepts Email Marketing,Accepts SMS Marketing\n${email},yes,no\n`;
      writeFileSync(join(fresh, 'collections.json'), collections('missing-tee'));
      writeFileSync(join(fresh, 'customers.csv'), customers('missing-ada@example.com'));

      const incomplete = await cli(fresh, ['--mock', '--phase', 'collections,customers']);

      expect(incomplete.code).toBe(1);
      expect(incomplete.stdout).toContain('collections: 1 total (0 applied, 1 failed, 0 pending, 0 skipped). NOT complete');
      expect(incomplete.stdout).toContain('customers: 1 total (0 applied, 0 failed, 1 pending, 0 skipped). NOT complete');
      expect(incomplete.stdout).toContain('2 phase(s) are NOT complete: collections, customers.');
      expect(incomplete.stdout).not.toContain('Done.');
      expect(checkpoint(fresh).collections).toEqual({ 3: 'ERROR: product not found: missing-tee' });

      // The products and customers are imported: the same run is complete.
      writeFileSync(join(fresh, 'collections.json'), collections('tee'));
      writeFileSync(join(fresh, 'customers.csv'), customers('ada@example.com'));

      const complete = await cli(fresh, ['--mock', '--phase', 'collections,customers']);

      expect(complete.code).toBe(0);
      expect(complete.stdout).toContain('collections: 1 total (1 applied, 0 failed, 0 pending, 0 skipped).');
      expect(complete.stdout).toContain('customers: 1 total (1 applied, 0 failed, 0 pending, 0 skipped).');
      expect(complete.stdout).toContain('Done. Nothing failed and nothing is pending.');
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  }, 30000);

  it('products still to be imported make the run exit non-zero — every other phase needs them', async () => {
    const fresh = mkdtempSync(join(tmpdir(), 'minshop-migrate-cli-products.'));
    try {
      // The mock store holds one product.
// The mock store answers any handle that does not start with `missing-`, so a
// plain second handle would read as already imported and the run would exit 0.
writeFileSync(join(fresh, 'products.csv'), 'Title,URL handle,Description\nTee,tee,A shirt.\nCap,missing-cap,A cap.\n');

      const result = await cli(fresh, ['--mock', '--phase', 'products']);

      expect(result.code).toBe(1);
      expect(result.stdout).toContain('products: 2 total (0 applied, 0 failed, 1 pending, 1 skipped). NOT complete');
      expect(result.stdout).toContain('1 not imported yet');
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  }, 30000);

  it('a checkpoint written by an older CLI is refused before a single request, and left as it was', async () => {
    const fresh = mkdtempSync(join(tmpdir(), 'minshop-migrate-cli-legacy.'));
    try {
      for (const file of PACKAGE_FILES) {
        writeFileSync(join(fresh, file), readFileSync(join(dir, file)));
      }
      // The old CLI wrote `done` without reading `userErrors`, so this file says
      // two things are finished that may not be.
      const legacy = JSON.stringify({
        version: 1,
        storeDomain: 'mock-store.myshopify.com',
        collections: { 3: 'done' },
        metafields: { 'product-1-minshop.short_description': 'done' },
      });
      writeFileSync(join(fresh, CHECKPOINT), legacy);

      const result = await cli(fresh, ['--mock', '--phase', 'collections,metafields']);

      expect(result.code).toBe(1);
      const output = `${result.stdout}${result.stderr}`;
      expect(output).toContain('written by an older version of the migration CLI (format 1; this CLI writes 2)');
      expect(output).toContain('Move it out of the package directory');
      expect(output).toContain('sending a create twice can duplicate it');
      expect(output).not.toContain('Shopify serves Admin API'); // stopped before the first request
      expect(readFileSync(join(fresh, CHECKPOINT), 'utf8')).toBe(legacy);
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  }, 30000);

  it('--publication naming a publication the store does not have fails the collections phase; nothing is created', async () => {
    const fresh = mkdtempSync(join(tmpdir(), 'minshop-migrate-cli-publication.'));
    try {
      for (const file of PACKAGE_FILES) {
        writeFileSync(join(fresh, file), readFileSync(join(dir, file)));
      }

      const result = await cli(fresh, [
        '--mock',
        '--phase',
        'collections',
        '--publication',
        'gid://shopify/Publication/404',
      ]);

      expect(result.code).toBe(1);
      expect(result.stdout).toContain('--publication gid://shopify/Publication/404 is not a publication this token can see');
      expect(checkpoint(fresh).collections).toEqual({ 3: expect.stringContaining('ERROR: not created:') });
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  }, 30000);
});

// ── what the docs say the CLI does ──────────────────────────────────────────

/**
 * An operator follows the docs, not the source. While the CLI was broken, the
 * docs kept asserting things it did not do — a mutation that no longer exists,
 * an order import that is not performed, a `--since` filter that does nothing —
 * so those statements are pinned here against the same documents.
 */
describe('what the docs say the CLI does', () => {
  const ROOT = new URL('../../', import.meta.url);
  const read = (file) => readFileSync(new URL(file, ROOT), 'utf8');
  /** [file, text] for every document that tells an operator what the CLI does. */
  const DOCS = [
    'README.md',
    'README.zh-CN.md',
    'docs/shopify-migration.md',
    'docs/shopify-migration.zh-CN.md',
    'docs/shopify-migration-checklist.md',
    'docs/shopify-migration-checklist.zh-CN.md',
    'docs/shopify-data-mapping.md',
    'docs/shopify-data-mapping.zh-CN.md',
  ].map((file) => [file, read(file)]);

  it('none names a request the CLI cannot send, a retired API version, or an effect --since does not have', () => {
    for (const [file, text] of DOCS) {
      expect(text, file).not.toMatch(/collectionProductsConnect|collectionUpdate|pageUpdate|redirectCreate\b/);
      // Marketing consent goes through its own mutations. `CustomerInput` is
      // what the old docs named as its source, and `customerUpdate(input` is
      // how the old CLI sent it (naming customerUpdate to say "not this" is fine).
      expect(text, file).not.toMatch(/CustomerInput|customerUpdate\(input/);
      expect(text, file).not.toMatch(/2024-10/);
      expect(text, file).not.toMatch(/--since incremental|--since` 增量|re-export with `--since`|`--since` 重新导出/);
      // The summary format before failed and pending items were told apart.
      expect(text, file).not.toMatch(/skipped this run/);
    }
  });

  it('every doc that describes the phases says a collection must be published; the guides say what the exit status means', () => {
    // (The READMEs only summarise the feature, and the field-by-field doc does
    // not talk about running anything.)
    const PHASE_DOCS = DOCS.filter(([file]) => file.startsWith('docs/'));
    expect(PHASE_DOCS).toHaveLength(6);

    for (const [file, text] of PHASE_DOCS) {
      expect(text, file).toMatch(/unpublished by default|默认未发布/);
    }
    for (const [file, text] of PHASE_DOCS.filter(([file]) => file.includes('migration'))) {
      expect(text, file).toMatch(/exit status|退出码/);
    }
  });

  it('none says the CLI migrates historical orders', () => {
    for (const [file, text] of DOCS) {
      expect(text, file).not.toMatch(/ALREADY PAID \+ FULFILLED|then `orders`|然后是 `orders`/);
    }
  });

  it('every heading a document cites in the migration guide exists there', () => {
    for (const [file, text] of [...DOCS, ['src/features/shopify/mapping.ts', read('src/features/shopify/mapping.ts')]]) {
      for (const [, target, heading] of text.matchAll(/(shopify-migration(?:\.zh-CN)?\.md)\)? → ["“]([^"”]+)["”]/g)) {
        expect(read(`docs/${target}`), `${file} cites ${heading}`).toContain(`## ${heading}`);
      }
    }
  });
});
