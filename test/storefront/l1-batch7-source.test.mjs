import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level guards for L1 batch 7 (dev-login-security / observability
// audits): wiring that unit tests of the pure helpers cannot see.
describe('l1 batch7 wiring guards', () => {
  const read = (p) => readFileSync(p, 'utf8');

  it('wires the auth limiter into the dev gate at the worker layer', () => {
    expect(read('src/worker.ts')).toContain('limiter: env.AUTH_RATE_LIMITER');
    const gate = read('src/features/auth/devGate.ts');
    expect(gate).toContain('checkRateLimit(options.limiter, request, DEV_LOGIN_PATH)');
    expect(gate).toContain('dev_gate_rate_limited');
    expect(gate).toContain('dev_gate_basic_failed');
  });

  it('masks log paths in middleware structured events', () => {
    const middleware = read('src/middleware.ts');
    expect(middleware).toContain("event: 'rate_limited', bucket, path: maskLogPath(path)");
    expect(middleware).toContain("event: 'request_timing', path: maskLogPath(path)");
    // No structured event may log the raw pathname again.
    expect(middleware).not.toMatch(/event: '[a-z_]+',[^}]*\bpath,/);
  });

  it('exposes build version on /api/health', () => {
    expect(read('src/pages/api/health.ts')).toContain('buildVersion(env.BUILD_SHA)');
  });
});
