import { describe, expect, it } from 'vitest';
import { classify, isDocsOnly } from '../../scripts/classify-changes.mjs';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

describe('documentation-only changes', () => {
  it('accepts only known collaboration documents', () => {
    expect(isDocsOnly(['AGENTS.md', 'docs/shopify-migration.md', '.github/pull_request_template.md'])).toBe(true);
    for (const path of ['src/content/page.md', 'docs/tool.js', '.github/workflows/verify.yml', 'package.json']) {
      expect(isDocsOnly(['README.md', path])).toBe(false);
    }
    expect(isDocsOnly([])).toBe(false);
  });

  it('uses the event range and treats both sides of renames as changes', () => {
    const base = 'a'.repeat(40), head = 'b'.repeat(40);
    const diff = (command, args) => {
      expect(command).toBe('git');
      expect(args).toEqual(['diff', '--no-renames', '--name-only', '-z', base, head]);
      return 'README.md\0src/content/page.md\0';
    };
    expect(classify({ EVENT_NAME: 'pull_request', PR_BASE: base, PR_HEAD: head }, diff)).toBe(false);
    expect(classify({ EVENT_NAME: 'push', PUSH_BASE: base, PUSH_HEAD: head }, () => 'AGENTS.md\0')).toBe(true);
  });

  it('defaults to full verification for manual runs and unavailable comparisons', () => {
    const sha = 'a'.repeat(40);
    expect(classify({ EVENT_NAME: 'workflow_dispatch' })).toBe(false);
    expect(classify({ EVENT_NAME: 'push', PUSH_BASE: '0'.repeat(40), PUSH_HEAD: sha })).toBe(false);
    expect(classify({ EVENT_NAME: 'push', PUSH_BASE: sha, PUSH_HEAD: sha }, () => { throw new Error('missing'); })).toBe(false);
  });

  it('classifies real multi-commit ranges and moves across the boundary', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'minshop-change-classifier-'));
    const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const commit = () => { git('add', '-A'); git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'test'); return git('rev-parse', 'HEAD'); };
    try {
      git('init');
      writeFileSync(join(cwd, 'README.md'), 'first\n');
      const base = commit();
      writeFileSync(join(cwd, 'README.md'), 'second\n');
      const docs = commit();
      mkdirSync(join(cwd, 'src'));
      git('mv', 'README.md', 'src/page.md');
      const moved = commit();
      const diff = (command, args, options) => execFileSync(command, args, { ...options, cwd });
      expect(classify({ EVENT_NAME: 'push', PUSH_BASE: base, PUSH_HEAD: docs }, diff)).toBe(true);
      expect(classify({ EVENT_NAME: 'push', PUSH_BASE: base, PUSH_HEAD: moved }, diff)).toBe(false);
      expect(classify({ EVENT_NAME: 'push', PUSH_BASE: docs, PUSH_HEAD: moved }, diff)).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
