#!/usr/bin/env node
/**
 * Per-theme verification: sync, contract suite, type check, build — for the theme
 * this process resolves (usually `THEME=<id> npm run verify:theme`).
 *
 * A script rather than an npm `&&` chain for one reason: `astro check` must be
 * told which theme to type-check. Its default tsconfig follows
 * theme.config.json — deliberately, so an env-selected process never
 * rewrites the shared file (see scripts/theme-css.mjs) — which means the
 * env-selected check has to pass its per-theme tsconfig explicitly, and npm
 * scripts cannot interpolate the resolved id portably.
 *
 * Deliberately narrower than `npm run verify`: what it omits (integration,
 * MCP, scaffold, Stripe country data) is theme-independent, and re-running it
 * per theme would triple the bill to re-prove the same thing.
 */
import { spawnSync } from 'node:child_process';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveTheme } from './themes.mjs';
import { themeTsconfigPath, writeThemeArtifacts } from './theme-css.mjs';

writeThemeArtifacts();
const { id, source } = resolveTheme();
const tsconfig = relative(process.cwd(), themeTsconfigPath(id));
console.log(`verify:theme — ${id} (from ${source})`);

// Spawn each tool's own CLI rather than `npx`. `npx` is a shell shim on Windows
// (npx.cmd), so spawning it without a shell fails with ENOENT before a single
// step runs — the script exited 1 having printed nothing but the banner, which
// reads as "the theme is broken" when nothing was tested. Resolving the bin
// path directly works on both platforms and skips an npx re-resolution per
// step. Same reasoning as scripts/dev-remote.mjs.
const modules = (path) => fileURLToPath(new URL(`../node_modules/${path}`, import.meta.url));
const here = (path) => fileURLToPath(new URL(path, import.meta.url));

const steps = [
  ['contract suite', modules('vitest/vitest.mjs'), ['run', 'test/storefront']],
  ['type check', modules('astro/bin/astro.mjs'), ['check', '--tsconfig', tsconfig]],
  ['build', modules('astro/bin/astro.mjs'), ['build']],
  ['built CSS', here('./check-built-css.mjs'), []],
];

for (const [name, file, args] of steps) {
  const { status, error } = spawnSync(process.execPath, [file, ...args], { stdio: 'inherit' });
  if (status !== 0) {
    // Name the step: `npm run verify:theme` is run per theme in CI, where the
    // log is the only clue to which of the four failed.
    console.error(`verify:theme — ${name} failed${error ? `: ${error.message}` : ''}`);
    process.exit(status ?? 1);
  }
}
