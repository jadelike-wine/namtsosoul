import { describe, expect, it } from 'vitest';
import { bodyH1Warning, bodyHasH1, missingChineseVersion } from './contentHints';

describe('missingChineseVersion', () => {
  it('flags a missing Chinese title or body', () => {
    expect(missingChineseVersion({ title_zh: null, body_markdown_zh: '正文' })).toBe(true);
    expect(missingChineseVersion({ title_zh: '标题', body_markdown_zh: '  ' })).toBe(true);
    expect(missingChineseVersion({ title_zh: null, body_markdown_zh: null })).toBe(true);
  });

  it('passes a fully translated page', () => {
    expect(missingChineseVersion({ title_zh: '标题', body_markdown_zh: '正文' })).toBe(false);
  });
});

describe('bodyHasH1', () => {
  it('detects an ATX h1 anywhere in the body', () => {
    expect(bodyHasH1('# Title\n\nText')).toBe(true);
    expect(bodyHasH1('Intro\n\n# Later heading')).toBe(true);
    expect(bodyHasH1('#')).toBe(true);
  });

  it('ignores h2 sections, hashtags, and fenced examples', () => {
    expect(bodyHasH1('## Section\n\nText #tag')).toBe(false);
    expect(bodyHasH1('```md\n# Example\n```\n\n## Real section')).toBe(false);
    expect(bodyHasH1('~~~\n# Example\n~~~')).toBe(false);
    expect(bodyHasH1(null)).toBe(false);
    expect(bodyHasH1('')).toBe(false);
  });

  it('warning names the fix in both languages', () => {
    expect(bodyH1Warning(false)).toContain('##');
    expect(bodyH1Warning(true)).toContain('##');
  });
});
