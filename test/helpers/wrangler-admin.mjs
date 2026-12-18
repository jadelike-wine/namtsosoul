import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { hashPassword } from '../../src/features/auth/password.ts';
import { signSession } from '../../src/features/auth/session.ts';

/**
 * Boot the BUILT Worker against an isolated state directory and drive it over
 * HTTP, authenticated the way the app itself authenticates an admin.
 *
 * Extracted from test/integration/admin-writes.mjs so a future admin-route test
 * can assert the same external behaviour without re-deriving the plumbing: which
 * port to use, how to seed a clean D1, how the gate expects a session, and how to
 * read a structured log line back out of wrangler's colourised output.
 *
 * Everything here is test scaffolding — no production code is imported except the
 * two pure helpers the app uses to hash a password and sign a session, so the
 * session format is never re-implemented here.
 */

export const repoRoot = path.resolve(import.meta.dirname, '../..');
const builtConfig = path.join(repoRoot, 'dist/server/wrangler.json');
const wranglerCli = path.join(repoRoot, 'node_modules/wrangler/bin/wrangler.js');
const HASH_KEY = 'admin_password_hash';

/** Every response observed in any phase — the "never a 500" gate reads this. */
export const observed = [];
/** Log files written by each started Worker, so a failure can dump all of them. */
export const workerLogs = [];
let worker = null;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Last `lines` lines of a log file; used for failure dumps and log assertions. */
export function tailOf(file, lines = 80) {
  try {
    return readFileSync(file, 'utf8').split('\n').slice(-lines).join('\n');
  } catch {
    return `(no log at ${file})`;
  }
}

export function dumpLogs() {
  for (const file of workerLogs) {
    console.error(`\n--- last 80 lines of ${path.basename(file)} ---`);
    console.error(tailOf(file));
  }
}

/** Run a setup command (wrangler CLI) and die with its stderr if it fails. */
export function run(args, label) {
  if (args[0] !== 'wrangler') throw new Error('Expected a Wrangler command');
  const result = spawnSync(process.execPath, [wranglerCli, ...args.slice(1)], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}`,
      X_LOCAL_OBSERVABILITY: 'false',
    },
  });
  if (result.status !== 0) {
    throw new Error(
      `${label} failed (exit ${result.status})\n${result.stderr || result.stdout || '(no output)'}`,
    );
  }
  return result.stdout ?? '';
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/**
 * Boot the built Worker on `port` and resolve once it answers a public request.
 *
 * `--var` is verified to win over the adapter-copied `dist/server/.dev.vars`
 * (that file carries the developer's own AUTH_SECRET): a session signed with
 * `authSecret` below is only accepted because the CLI var took effect, so the
 * authentication in every phase is the real gate, not a bypass.
 */
export async function startWorker({ stateDir, port, authSecret, cacheEnabled = false, label }) {
  const logPath = path.join(stateDir, `${label ?? (cacheEnabled ? 'cache-on' : 'cache-off')}.log`);
  workerLogs.push(logPath);
  appendFileSync(logPath, '');

  const args = [
    'wrangler',
    'dev',
    '--config',
    builtConfig,
    '--persist-to',
    stateDir,
    '--ip',
    '127.0.0.1',
    '--port',
    String(port),
    '--var',
    `AUTH_SECRET:${authSecret}`,
  ];
  if (cacheEnabled) args.push('--var', 'CACHE_ENABLED:true');

  // detached: wrangler spawns workerd, so kill the whole group — a worker left
  // listening after the test would make the next run non-deterministic.
  const child = spawn(process.execPath, [wranglerCli, ...args.slice(1)], {
    cwd: repoRoot,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}`,
      // Observability capture adds collector/tail services to the dev proxy, and
      // with it on the proxy has been seen answering its own bare 500 without
      // ever invoking the Worker. See test/integration/d1-integration.sh.
      X_LOCAL_OBSERVABILITY: 'false',
    },
  });
  worker = { child, logPath };
  const pump = (chunk) => appendFileSync(logPath, chunk);
  child.stdout.on('data', pump);
  child.stderr.on('data', pump);

  let exited = false;
  child.once('exit', () => {
    exited = true;
  });

  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (exited) {
      throw new Error(`wrangler dev exited before becoming ready (see ${path.basename(logPath)})`);
    }
    try {
      const res = await fetch(`${origin}/api/products?limit=1`, {
        signal: AbortSignal.timeout(10_000),
      });
      await res.text();
      if (res.ok) return { origin, logPath };
    } catch {
      // Not listening yet, or the dev proxy dropped the connection: retry.
    }
    await sleep(250);
  }
  throw new Error(`Worker did not become ready within 90s on ${origin}`);
}

async function waitForExit(exited, timeoutMs) {
  let timeout;
  try {
    const deadline = new Promise((resolve) => {
      timeout = setTimeout(resolve, timeoutMs, false);
    });
    return await Promise.race([exited.then(() => true), deadline]);
  } finally {
    // A pending timeout would keep the test process alive after the Worker exits.
    clearTimeout(timeout);
  }
}

export async function stopWorker() {
  const current = worker;
  if (!current) return;
  worker = null;
  const { child } = current;
  if (child.exitCode !== null || child.signalCode !== null) return;

  const exited = new Promise((resolve) => child.once('exit', resolve));
  if (process.platform === 'win32') {
    // Windows does not support signalling a negative process-group id.
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    await waitForExit(exited, 8_000);
    return;
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
  if (!(await waitForExit(exited, 8_000))) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
    await waitForExit(exited, 5_000);
  }
}

/**
 * One HTTP exchange. Redirects are NOT followed — the 303 and its Location are
 * the observable under test. A transport failure is retried (`wrangler dev`
 * occasionally drops a connection), a completed response never is.
 */
export async function request(origin, target, { method = 'GET', headers = {}, body } = {}) {
  const url = new URL(target, origin);
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        method,
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
      });
      const text = await res.text();
      observed.push({ method, path: url.pathname + url.search, status: res.status });
      return { status: res.status, location: res.headers.get('location'), text };
    } catch (error) {
      if (attempt >= 3) {
        throw new Error(
          `no response from ${method} ${url.pathname} after 3 attempts: ${error.message}`,
        );
      }
      await sleep(1_000);
    }
  }
}

/** POST the way the admin's own form does: same-origin body + session cookie. */
export function postForm(origin, target, cookie, fields) {
  return request(origin, target, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/x-www-form-urlencoded',
      cookie,
    },
    body: new URLSearchParams(fields).toString(),
  });
}

/** Read `?warn=` off a redirect target the way the admin layout does. */
export function warnCodes(location, origin) {
  const url = new URL(location, origin);
  return url.searchParams
    .getAll('warn')
    .flatMap((value) => value.split(','))
    .map((code) => code.trim())
    .filter(Boolean);
}

/** Structured log lines: wrangler colourises console.error, so slice out the JSON. */
export async function purgeFailureLines(logPath) {
  const text = await readFile(logPath, 'utf8');
  const found = [];
  for (const line of text.split('\n')) {
    if (!line.includes('workers_cache_purge_failed')) continue;
    const start = line.indexOf('{');
    const end = line.lastIndexOf('}');
    if (start === -1 || end <= start) continue;
    try {
      const parsed = JSON.parse(line.slice(start, end + 1));
      if (parsed.event === 'workers_cache_purge_failed') found.push(parsed);
    } catch {
      // A wrapped or truncated line is not evidence; another line carries it.
    }
  }
  return found;
}

/**
 * Seed a clean room: brand-new D1 + R2 state, the shipped seed data, a finished
 * setup wizard, and a real PBKDF2 admin credential. Returns the credential's
 * hash, which is also the session's tag source.
 */
export async function seedCleanStore(stateDir, password) {
  run(
    ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', stateDir],
    'migrations apply',
  );

  // Finishing the wizard stops the storefront being funnelled to /admin/setup;
  // the password row puts the built Worker's gate into password-session mode.
  const passwordHash = await hashPassword(password);
  const seed = await readFile(path.join(repoRoot, 'seed.sql'), 'utf8');
  const settings = `INSERT OR REPLACE INTO settings (key, value) VALUES ('setup_complete', '1'), ('${HASH_KEY}', '${passwordHash}');`;
  const fixturePath = path.join(stateDir, 'seed.sql');
  await writeFile(fixturePath, `${seed}\n${settings}\n`, 'utf8');
  run(
    ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--file', fixturePath],
    'seed catalog and setup settings',
  );
  return passwordHash;
}

/** The cookie the app itself would have issued from /admin/login. */
export async function adminCookie({ authSecret, passwordHash, ttlSeconds = 3_600 }) {
  const token = await signSession(
    authSecret,
    passwordHash,
    ttlSeconds,
    Math.floor(Date.now() / 1000),
  );
  return `admin_session=${token}`;
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|mts|astro|mjs|json|css|sql)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** dist/ must be newer than everything it was built from, or the test lies. */
export function assertBuiltArtifactIsFresh() {
  if (!statSync(builtConfig, { throwIfNoEntry: false })) {
    throw new Error(
      `missing ${path.relative(repoRoot, builtConfig)} — build first: npx astro build (or npm run test:d1)`,
    );
  }
  const built = statSync(path.join(repoRoot, 'dist/server/entry.mjs')).mtimeMs;
  const sources = [
    path.join(repoRoot, 'wrangler.jsonc'),
    path.join(repoRoot, 'astro.config.mjs'),
    ...walk(path.join(repoRoot, 'src')),
    ...walk(path.join(repoRoot, 'migrations')),
  ];
  for (const file of sources) {
    if (statSync(file).mtimeMs > built) {
      throw new Error(
        `dist/ is stale: ${path.relative(repoRoot, file)} is newer than dist/server/entry.mjs.\n` +
          'Run npx astro build (or npm run test:d1) so this test exercises the current source.',
      );
    }
  }
}

/**
 * Find the product's row in the admin list and read the two links it carries:
 * its edit page (the prod_ public id) and its storefront page (the slug). Both
 * come from the rendered HTML, so nothing about the DB layout is assumed.
 */
export function rowFor(html, name) {
  const row = html.split('<tr').find((segment) => segment.includes(name));
  if (!row) return null;
  // `href="/products/…"` and not the `/admin/products/…/edit` href beside it.
  const edit = row.match(/\/admin\/products\/(prod_[0-9a-z]+)\/edit/);
  const view = row.match(/href="\/products\/([^"]+)"/);
  return { publicId: edit?.[1] ?? null, slug: view?.[1] ?? null };
}

export function requireRow(html, name, where) {
  const row = rowFor(html, name);
  assert.ok(row, `"${name}" is missing from the admin product list (${where})`);
  assert.ok(row.publicId, `the list row for "${name}" has no edit link (${where})`);
  assert.ok(row.slug, `the list row for "${name}" has no storefront link (${where})`);
  return row;
}
