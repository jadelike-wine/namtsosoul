import { describe, it, expect } from 'vitest';
import { parsePageForm } from './form';
import { pageSlugify } from './slug';

const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};

describe('parsePageForm', () => {
  it('accepts a minimal page', () => {
    const parsed = parsePageForm(form({ title: 'About us' }));
    expect(parsed).toEqual({
      data: {
        title: 'About us',
        title_zh: null,
        slug: '',
        body_markdown: '',
        body_markdown_zh: null,
        published: 0,
        layout: 'standard',
      },
    });
  });

  it('accepts a known layout preset', () => {
    expect(parsePageForm(form({ title: 'A', layout: 'wide' }))).toHaveProperty(
      'data.layout',
      'wide',
    );
  });

  it('falls back to the default layout for an unknown preset', () => {
    expect(parsePageForm(form({ title: 'A', layout: 'nope' }))).toHaveProperty(
      'data.layout',
      'standard',
    );
  });

  it('requires a title', () => {
    expect(parsePageForm(form({ title: '   ' }))).toEqual({ error: 'Title is required.' });
  });

  it('rejects an over-long title', () => {
    const result = parsePageForm(form({ title: 'x'.repeat(121) }));
    expect(result).toHaveProperty('error');
  });

  it('accepts a title at the limit', () => {
    expect(parsePageForm(form({ title: 'x'.repeat(120) }))).toHaveProperty('data');
  });

  it('rejects a body over 100,000 characters', () => {
    const result = parsePageForm(form({ title: 'A', body_markdown: 'x'.repeat(100_001) }));
    expect(result).toHaveProperty('error');
  });

  it('treats a present checkbox as published', () => {
    const parsed = parsePageForm(form({ title: 'A', published: 'on' }));
    expect(parsed).toHaveProperty('data.published', 1);
  });

  it('treats an absent checkbox as draft', () => {
    expect(parsePageForm(form({ title: 'A' }))).toHaveProperty('data.published', 0);
  });

  it('preserves body whitespace, which is meaningful in Markdown', () => {
    const parsed = parsePageForm(form({ title: 'A', body_markdown: '  indented\n\n- list' }));
    expect(parsed).toHaveProperty('data.body_markdown', '  indented\n\n- list');
  });

  it('parses the optional Chinese translation fields', () => {
    const zh = parsePageForm(
      form({ title: 'Returns', title_zh: ' 退换与保修 ', body_markdown_zh: '## 政策\n\n内容' }),
    );
    expect(zh).toHaveProperty('data.title_zh', '退换与保修');
    expect(zh).toHaveProperty('data.body_markdown_zh', '## 政策\n\n内容');
  });

  it('treats blank Chinese fields as absent so the storefront falls back to English', () => {
    const blank = parsePageForm(form({ title: 'Returns', title_zh: '   ', body_markdown_zh: ' \n ' }));
    expect(blank).toHaveProperty('data.title_zh', null);
    expect(blank).toHaveProperty('data.body_markdown_zh', null);
  });

  it('rejects an over-long Chinese title or body', () => {
    expect(parsePageForm(form({ title: 'A', title_zh: 'x'.repeat(121) }))).toHaveProperty(
      'error',
      'Chinese title must be 120 characters or fewer.',
    );
    expect(
      parsePageForm(form({ title: 'A', body_markdown_zh: 'x'.repeat(100_001) })),
    ).toHaveProperty('error');
  });
});

describe('pageSlugify', () => {
  it('slugifies a title', () => {
    expect(pageSlugify('Shipping & Returns')).toBe('shipping-returns');
  });

  it('falls back to `page`, not the product helper default', () => {
    // slugify() returns 'product' for input that reduces to nothing, which would
    // be a confusing slug for a content page.
    expect(pageSlugify('!!!')).toBe('page');
    expect(pageSlugify('')).toBe('page');
  });

  it('still honours a title that genuinely says "product"', () => {
    expect(pageSlugify('Product care')).toBe('product-care');
    expect(pageSlugify('Product')).toBe('product');
  });
});
