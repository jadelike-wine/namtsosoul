import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client } from '../../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StreamableHTTPClientTransport } from '../../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js';

const root = path.resolve(import.meta.dirname, '../..');
const token = 'local-integration-token';
const stateDir = await mkdtemp(path.join(os.tmpdir(), 'minshop-mcp-integration-'));
const configPath = path.join(root, 'mcp', `.wrangler-integration-${crypto.randomUUID()}.jsonc`);
let worker;
const clients = [];
let log = '';

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

try {
  const config = (await readFile(path.join(root, 'mcp/wrangler.template.jsonc'), 'utf8'))
    .replaceAll('__NAME__', 'minshop-test')
    .replaceAll('__DB_NAME__', 'minshop-test-db')
    .replaceAll('__DB_ID__', '00000000-0000-0000-0000-000000000000');
  await writeFile(configPath, config);
  const port = await freePort();
  const url = new URL(`http://127.0.0.1:${port}/mcp`);
  worker = spawn(process.execPath, [path.join(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev',
    '--config', configPath, '--persist-to', stateDir, '--ip', '127.0.0.1', '--port', String(port),
    '--var', `MCP_TOKEN:${token}`], {
    cwd: root, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, X_LOCAL_OBSERVABILITY: 'false', WRANGLER_SEND_METRICS: 'false' },
  });
  worker.stdout.on('data', (chunk) => { log += chunk.toString(); });
  worker.stderr.on('data', (chunk) => { log += chunk.toString(); });
  const deadline = Date.now() + 90_000;
  let ready = false;
  while (Date.now() < deadline && worker.exitCode === null) {
    try {
      const res = await fetch(new URL('/', url), { signal: AbortSignal.timeout(2000) });
      if (res.status === 404) { ready = true; break; }
    } catch { /* server is starting */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(ready, `MCP Worker did not become ready: ${log.slice(-4000)}`);

  const denied = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer wrong-token' } });
  assert.equal(denied.status, 401, 'invalid credentials must not downgrade to buyer access');

  async function toolNames(authorization) {
    const client = new Client({ name: 'minshop-integration', version: '1.0.0' });
    clients.push(client);
    const headers = authorization ? { Authorization: authorization } : {};
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
    return (await client.listTools()).tools.map((tool) => tool.name);
  }
  const buyer = await toolNames();
  assert.ok(buyer.includes('browse_products'));
  assert.ok(!buyer.includes('list_products'), 'buyer session must not expose operator tools');
  const operator = await toolNames(`Bearer ${token}`);
  assert.ok(operator.includes('browse_products'));
  assert.ok(operator.includes('list_products'), 'operator session must expose operator tools');
  console.log('MCP integration passed: buyer, operator, and invalid-token boundaries');
} finally {
  for (const client of clients) await client.close().catch(() => {});
  if (worker && worker.exitCode === null) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(worker.pid), '/t', '/f'], { stdio: 'ignore' });
    else { try { process.kill(-worker.pid, 'SIGTERM'); } catch { worker.kill('SIGTERM'); } }
    await Promise.race([new Promise((resolve) => worker.once('exit', resolve)), new Promise((resolve) => setTimeout(resolve, 5000))]);
  }
  await unlink(configPath).catch(() => {});
  if (path.dirname(stateDir) === os.tmpdir() && path.basename(stateDir).startsWith('minshop-mcp-integration-')) {
    await rm(stateDir, { recursive: true, force: true });
  }
}
