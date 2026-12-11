import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const workflow = parse(readFileSync('.github/workflows/verify.yml', 'utf8'));

describe('production deployment gate', () => {
  it('runs only for a main push after the verification and every theme job succeeds', () => {
    const deploy = workflow.jobs.deploy;
    expect(deploy.needs).toEqual(expect.arrayContaining(['verify', 'discover', 'themes']));
    expect(deploy.if).toContain("github.event_name == 'push'");
    expect(deploy.if).toContain("github.ref == 'refs/heads/main'");
    expect(deploy.if).not.toContain('always()');
    expect(deploy.steps.some((step) => step.run === 'npm run deploy')).toBe(true);
  });

  it('does not cancel an active deployment when a newer push arrives', () => {
    expect(workflow.concurrency['cancel-in-progress']).toBe(false);
  });
});
