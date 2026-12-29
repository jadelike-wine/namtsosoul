import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const workflow = parse(readFileSync('.github/workflows/verify.yml', 'utf8'));

describe('production deployment gate', () => {
  it('runs only for a main push after the verification job succeeds', () => {
    const deploy = workflow.jobs.deploy;
    expect(deploy.needs).toEqual(['verify']);
    expect(deploy.if).toContain("github.event_name == 'push'");
    expect(deploy.if).toContain("github.ref == 'refs/heads/main'");
    expect(deploy.if).not.toContain('always()');
    expect(deploy.steps.some((step) => step.run === 'npm run deploy')).toBe(true);
  });

  it('stamps BUILD_SHA on both deploy jobs for /api/health', () => {
    const prod = workflow.jobs.deploy.steps.find((step) => step.run === 'npm run deploy');
    expect(prod.env.BUILD_SHA).toContain('github.sha');
    const dev = workflow.jobs['deploy-dev'].steps.map((step) => step.run ?? '').join('\n');
    expect(dev).toContain('--var BUILD_SHA:${{ github.sha }}');
  });

  it('does not cancel an active deployment when a newer push arrives', () => {
    expect(workflow.concurrency['cancel-in-progress']).toBe(false);
  });
});
