import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import Assignments from './Assignments.astro';
import type { Block } from './db';
import { assign, parseBlock, saveBlock } from './db';
import { storyAdminError } from './errors';
import { formError } from '../i18n/locale';

function form() {
  const f = new FormData();
  f.set('name', 'Internal');
  f.set('title', 'Title');
  f.set('layout', 'left');
  return f;
}

function block(overrides: Partial<Block> = {}): Block {
  return {
    id: 7,
    name: 'Mantra Story',
    eyebrow: 'Craft',
    eyebrow_zh: '',
    title: 'Made to be kept',
    title_zh: '',
    body_markdown: 'Body',
    body_markdown_zh: '',
    image_key: null,
    image_alt: '',
    image_alt_zh: '',
    layout: 'left',
    enabled: 1,
    cards: [],
    ...overrides,
  };
}

describe('product story validation errors', () => {
  it('throws canonical English messages instead of joining both languages', () => {
    const missing = new FormData();
    expect(() => parseBlock(missing)).toThrow('Name and title are required.');

    const tooLong = form();
    tooLong.set('eyebrow', 'x'.repeat(501));
    expect(() => parseBlock(tooLong)).toThrow('Text is too long.');

    const tooManyCards = form();
    for (let i = 0; i < 25; i++) tooManyCards.append('card_title', `Card ${i}`);
    expect(() => parseBlock(tooManyCards)).toThrow('Use up to 24 complete cards.');

    const badLayout = form();
    badLayout.set('layout', 'unknown');
    expect(() => parseBlock(badLayout)).toThrow('Invalid layout.');

    const missingAlt = form();
    missingAlt.set('image_key', 'media/test.png');
    expect(() => parseBlock(missingAlt)).toThrow('Image alt is required.');
  });

  it('keeps saveBlock and assign validation messages canonical too', async () => {
    const mediaBody = Array.from({ length: 13 }, (_, i) => `![Image ${i}](/images/media/${i}.png)`).join('\n');
    const tooManyMedia = { ...parseBlock(form()), id: 1, body_markdown: mediaBody };
    await expect(saveBlock(null as never, 1, tooManyMedia)).rejects.toThrow('Use up to 12 media images per story.');
    await expect(assign(null as never, 1, [1, 1])).rejects.toThrow('Invalid or duplicate stories.');
  });

  it('localizes known errors at display time and preserves unfamiliar text', () => {
    expect(formError('zh-CN', 'Name and title are required.')).toBe('名称和标题必填。');
    expect(formError('zh-CN', 'Image alt is required.')).toBe('图片替代文本（alt）必填。');
    expect(formError('zh-CN', 'Invalid or duplicate stories.')).toBe('故事无效或重复。');
    expect(formError('en', 'Name and title are required.')).toBe('Name and title are required.');
    expect(formError('zh-CN', 'Some database failure')).toBe('Some database failure');
  });
});

describe('stored product-story document errors', () => {
  it('translates read-path errors for Chinese while keeping the English dictionary', () => {
    expect(storyAdminError('zh-CN', 'The stored story configuration is not valid JSON.')).toBe(
      '已保存的故事配置不是有效的 JSON。',
    );
    expect(storyAdminError('zh-CN', 'Unsupported story schema version 9.')).toBe(
      '不支持的已保存故事配置版本：9。',
    );
    expect(storyAdminError('zh-CN', 'Title must be 80 characters or fewer.')).toBe('标题不能超过 80 个字符。');
    expect(storyAdminError('en', 'The stored story configuration is not valid JSON.')).toBe(
      'The stored story configuration is not valid JSON.',
    );
    expect(storyAdminError('zh-CN', 'Something unexpected happened.')).toBe('Something unexpected happened.');
  });
});

describe('product editor story assignments', () => {
  const product = { id: 1, public_id: 'prod_test' };
  const library = [
    block(),
    block({
      id: 8,
      name: '品牌故事',
      title: 'Our studio',
      eyebrow_zh: '品牌',
      title_zh: '我们的工作室',
      enabled: 0,
    }),
  ];

  async function render(locale: 'en' | 'zh-CN', libraryProp = library, selectedIds = [7, 8]) {
    const container = await AstroContainer.create();
    return container.renderToString(Assignments, {
      props: { product, locale, library: libraryProp, selectedIds },
    });
  }

  it('renders only Chinese interface copy and keeps merchant names', async () => {
    const html = await render('zh-CN');
    expect(html).toContain('>商品故事模块<');
    expect(html).toContain('>保存故事关联<');
    expect(html).toContain('>管理故事库<');
    expect(html).toContain('>移除<');
    expect(html).toContain('aria-label="故事"');
    expect(html).toContain('aria-label="上移 Mantra Story"');
    expect(html).toContain('（已禁用）');
    expect(html).toContain('Mantra Story');
    expect(html).toContain('品牌故事');
    expect(html).not.toContain('>Product Story Blocks<');
    expect(html).not.toContain('>Save stories<');
    expect(html).not.toContain('>Remove<');
    expect(html).not.toContain('aria-label="Story"');
  });

  it('renders only English interface copy when the locale is en', async () => {
    const html = await render('en');
    expect(html).toContain('>Product Story Blocks<');
    expect(html).toContain('>Save stories<');
    expect(html).toContain('>Manage library<');
    expect(html).toContain('>Remove<');
    expect(html).toContain('aria-label="Story"');
    expect(html).toContain('aria-label="Remove 品牌故事"');
    expect(html).toContain(' (Disabled)');
    expect(html).toContain('Mantra Story');
    expect(html).toContain('品牌故事');
    expect(html).not.toContain('商品故事模块');
    expect(html).not.toContain('保存故事关联');
    expect(html).not.toContain('管理故事库');
  });

  it('localizes empty states when the library or assignment list is empty', async () => {
    const zh = await render('zh-CN', [], []);
    expect(zh).toContain('故事库中还没有故事');
    expect(zh).toContain('暂未关联任何故事');
    const en = await render('en', [], []);
    expect(en).toContain('No stories in the library yet');
    expect(en).toContain('No stories assigned yet');
  });
});
