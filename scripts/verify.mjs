import { spawnSync } from 'node:child_process';
import { constants } from 'node:os';
import { resolve } from 'node:path';

const integration = process.argv[2] === 'integration';
const scope = integration ? 'integration' : 'verify';
const npm = process.env.npm_execpath;
const root = resolve(import.meta.dirname, '..');

if (!integration && !npm) {
  console.error('Run the complete gate with npm run verify.');
  process.exit(1);
}

const integrationTests = [
  ['Reservations', 'reservations'],
  ['Refunds', 'refunds'],
  ['PayPal checkout', 'paypal'],
  ['Media', 'media'],
  ['Product story blocks', 'story-blocks'],
  ['Product FAQs', 'product-faqs'],
  ['Guest access', 'guest-access'],
  ['Customer authentication', 'customer-auth'],
  ['Shipping', 'shipping'],
  ['Admin writes', 'admin-writes'],
  ['Item notes', 'item-notes'],
];

// Use the local Node entry points directly so Windows needs no command wrappers.
const stages = integration
  ? [
      ...integrationTests.map(([name, file]) => [
        name, '--experimental-strip-types', `test/integration/${file}.mjs`,
      ]),
      ['D1 Worker', 'scripts/run-bash.mjs', 'test/integration/d1-integration.sh'],
    ]
  : [
      ['Unit tests', 'node_modules/vitest/vitest.mjs', 'run'],
      ['Astro diagnostics', 'node_modules/astro/bin/astro.mjs', 'check'],
      ['Storefront boundary', npm, 'run', 'boundary:check'],
      ['Production build', 'node_modules/astro/bin/astro.mjs', 'build'],
      ['Compiled CSS', 'scripts/check-built-css.mjs'],
      ['Integration tests', npm, 'run', 'test:integration'],
      ['Stripe countries', '--experimental-strip-types', 'scripts/check-stripe-countries.mjs'],
      ['MCP checks', npm, 'run', 'mcp:check'],
      ['Scaffold checks', npm, 'run', 'scaffold:check'],
    ];

function elapsed(start) {
  return `${((performance.now() - start) / 1000).toFixed(2)}s`;
}

const start = performance.now();
for (const [name, ...args] of stages) {
  console.log(`[${scope}] ${name}...`);
  const stageStart = performance.now();
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
  });

  if (result.status !== 0) {
    const signal = constants.signals[result.signal];
    process.exitCode = result.status ?? (signal ? 128 + signal : 1);
    const reason = result.error?.message ?? result.signal ?? `exit ${process.exitCode}`;
    console.error(`[${scope}] ${name} failed in ${elapsed(stageStart)} (${reason})`);
    break;
  }

  console.log(`[${scope}] ${name} passed in ${elapsed(stageStart)}`);
}

console.log(`[${scope}] Total: ${elapsed(start)}`);
