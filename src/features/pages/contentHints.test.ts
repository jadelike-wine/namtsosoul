import { describe, expect, it } from 'vitest';
import {
  bodyH1Warning,
  bodyHasH1,
  emptyPublishedBody,
  footerTruncationWarning,
  missingChineseVersion,
  pageUpdatedLabel,
} from './contentHints';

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

describe('footerTruncationWarning', () => {
  it('is silent at or under the cap, counts the hidden pages past it', () => {
    expect(footerTruncationWarning(50, 50, false)).toBeNull();
    expect(footerTruncationWarning(3, 50, true)).toBeNull();
    expect(footerTruncationWarning(53, 50, false)).toContain('3 page(s)');
    expect(footerTruncationWarning(53, 50, true)).toContain('3 个页面');
  });
});

describe('emptyPublishedBody', () => {
  it('flags only published pages with a blank body', () => {
    expect(emptyPublishedBody({ published: 1, body_markdown: '  ' })).toBe(true);
    expect(emptyPublishedBody({ published: 1, body_markdown: 'Text' })).toBe(false);
    expect(emptyPublishedBody({ published: 0, body_markdown: '' })).toBe(false);
  });
});

describe('pageUpdatedLabel', () => {
  it('formats the stored UTC timestamp in both languages', () => {
    expect(pageUpdatedLabel('2026-12-30 08:03:34', false)).toEqual({
      label: 'Last updated Dec 30, 2026',
      iso: '2026-12-30',
    });
    expect(pageUpdatedLabel('2026-12-30 08:03:34', true)?.label).toContain('最后更新');
  });

  it('never invents a date for missing or malformed values', () => {
    expect(pageUpdatedLabel(null, false)).toBeNull();
    expect(pageUpdatedLabel('not-a-date', false)).toBeNull();
  });
});
