/**
 * `npm run dev:remote` — start `astro dev` against the DEPLOYED bindings.
 *
 * Cloudflare's Vite plugin (which the Astro Cloudflare adapter wraps) routes a
 * binding to the deployed resource only when that binding says `"remote": true` in
 * the Wrangler config it reads. There is no CLI flag and no env var for it, so the
 * only seam is `platformProxy`/`configPath`: astro.config.mjs reads
 * MINSHOP_WRANGLER_CONFIG and hands it to the adapter, and this wrapper sets it.
 *
 * Using a second config file instead of flipping a flag in wrangler.jsonc keeps the
 * committed production config honest — plain `npm run dev` stays local, and a deploy
 * can never be built from a config that points at remote storage.
 *
 * Extra args pass through: `npm run dev:remote -- --port 4400`.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const config = 'wrangler.dev-remote.jsonc';

if (!existsSync(new URL(config, `file://${root.replace(/\\/g, '/')}/`))) {
  console.error(`dev:remote: ${config} is missing — it declares the deployed bindings.`);
  process.exit(1);
}

// Spawn Astro's own CLI rather than `npx`, which would re-resolve the binary per
// run and needs a shell on Windows.
const astroBin = fileURLToPath(new URL('../node_modules/astro/bin/astro.mjs', import.meta.url));
const child = spawn(process.execPath, [astroBin, 'dev', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, MINSHOP_WRANGLER_CONFIG: config },
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
