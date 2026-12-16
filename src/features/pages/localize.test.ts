import { describe, expect, it } from 'vitest';
import { localizedPage } from './localize';

const page = {
  title: 'Return & Warranty',
  title_zh: '退换与保修',
  body_markdown: '## Our Commitment',
  body_markdown_zh: '## 我们的承诺',
};

describe('localizedPage', () => {
  it('returns the English source for English', () => {
    expect(localizedPage(page, 'en')).toEqual({
      title: 'Return & Warranty',
      bodyMarkdown: '## Our Commitment',
    });
  });

  it('returns the Chinese title and body for zh-CN', () => {
    expect(localizedPage(page, 'zh-CN')).toEqual({
      title: '退换与保修',
      bodyMarkdown: '## 我们的承诺',
    });
  });

  it('falls back to English per field when a translation is absent or blank', () => {
    expect(
      localizedPage({ ...page, title_zh: null, body_markdown_zh: null }, 'zh-CN'),
    ).toEqual({ title: 'Return & Warranty', bodyMarkdown: '## Our Commitment' });
    expect(
      localizedPage({ ...page, title_zh: '  ', body_markdown_zh: ' ' }, 'zh-CN'),
    ).toEqual({ title: 'Return & Warranty', bodyMarkdown: '## Our Commitment' });
  });
});
