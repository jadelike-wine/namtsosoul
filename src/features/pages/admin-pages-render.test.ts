import { beforeEach, describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';

/**
 * Renders the admin page-library templates with their D1 reader mocked, so the
 * copy is checked in both languages against real template output. Page titles
 * and body copy are merchant content and stay as typed.
 */

const mocks = vi.hoisted(() => ({
  listPages: vi.fn(),
  menuReferencesFor: vi.fn(),
  getPageByPublicId: vi.fn(),
}));

vi.mock('../../layouts/AdminLayout.astro', async () => {
  const stub = await import('./fixtures/AdminLayoutStub.astro');
  return { default: stub.default };
});
vi.mock('../media/MediaPicker.astro', async () => {
  const stub = await import('./fixtures/MediaPickerStub.astro');
  return { default: stub.default };
});
vi.mock('./db', () => ({
  MAX_FOOTER_PAGE_LINKS: 50,
  listPages: mocks.listPages,
  getPageByPublicId: mocks.getPageByPublicId,
}));
vi.mock('../navigation/admin', () => ({ menuReferencesFor: mocks.menuReferencesFor }));

import PagesIndex from '../../pages/admin/pages/index.astro';
import NewPage from '../../pages/admin/pages/new.astro';
import EditPage from '../../pages/admin/pages/[id]/edit.astro';

const PAGE_PUBLIC_ID = 'page_aaaaaaaaaa';

const page = (over: Record<string, unknown> = {}) => ({
  id: 1,
  public_id: PAGE_PUBLIC_ID,
  title: 'About Kailash',
  title_zh: '关于我们',
  slug: 'about',
  body_markdown: '# Our story',
  body_markdown_zh: '## 我们的故事',
  layout: 'editorial',
  published: 1,
  updated_at: '2026-01-02 03:04:05',
  ...over,
});

const render = async (
  Component: unknown,
  options: { path: string; locale: 'en' | 'zh-CN'; params?: Record<string, string> },
) => {
  const container = await AstroContainer.create();
  return container.renderToString(Component as never, {
    request: new Request(`http://localhost${options.path}`, {
      headers: { cookie: `locale=${options.locale}` },
    }),
    params: options.params,
    locals: { settings: { timeZone: 'UTC', setupComplete: true } } as never,
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listPages.mockResolvedValue([
    page(),
    page({
      id: 2,
      public_id: 'page_bbbbbbbbbb',
      title: 'Draft notes',
      title_zh: null,
      slug: 'draft-notes',
      published: 0,
      layout: 'standard',
    }),
  ]);
  mocks.menuReferencesFor.mockResolvedValue(new Map([[1, ['header']]]));
  mocks.getPageByPublicId.mockResolvedValue(page());
});

describe('new page form', () => {
  it('shows the localized validation error and slug hint for zh-CN', async () => {
    const html = await render(NewPage, {
      path: '/admin/pages/new?error=Title%20is%20required.',
      locale: 'zh-CN',
    });
    expect(html).toContain('新建页面');
    expect(html).toContain('请输入标题。');
    expect(html).toContain('网址标识');
    expect(html).toContain('创建草稿');
    // The angle brackets in the sample path are escaped once for HTML, not twice.
    expect(html).toContain('/pages/&lt;slug&gt;。');
    expect(html).not.toContain('&amp;lt;');
    expect(html).not.toContain('Create draft');
    expect(html).not.toContain('Title is required.');
  });

  it('shows the English form for en', async () => {
    const html = await render(NewPage, {
      path: '/admin/pages/new?error=Title%20is%20required.',
      locale: 'en',
    });
    expect(html).toContain('New page');
    expect(html).toContain('Title is required.');
    expect(html).toContain('/pages/&lt;slug&gt;.');
    expect(html).toContain('Create draft');
    expect(html).not.toContain('创建草稿');
  });
});

describe('pages list', () => {
  it('localizes statuses, actions and the navigation-reference delete confirmation for zh-CN', async () => {
    const html = await render(PagesIndex, { path: '/admin/pages', locale: 'zh-CN' });
    expect(html).toContain('新建页面');
    expect(html).toContain('已发布');
    expect(html).toContain('草稿');
    expect(html).toContain('查看');
    expect(html).toContain('编辑');
    expect(html).toContain('删除');
    expect(html).toContain('此页面已被导航引用。删除后店铺前台的该链接会被隐藏。是否继续？');
    expect(html).toContain('删除此页面？');
    expect(html).not.toContain('Delete this page?');
    expect(html).not.toContain('This page is linked from your navigation.');
    expect(html).not.toContain('>Published<');
    // Merchant content stays as typed, including the Chinese title of a page.
    expect(html).toContain('About Kailash');
    expect(html).toContain('/pages/about');
    // Only the untranslated draft is flagged; the translated page is not.
    expect(html.match(/缺中文版/g)).toHaveLength(1);
  });

  it('keeps English labels and confirmations for en', async () => {
    const html = await render(PagesIndex, { path: '/admin/pages', locale: 'en' });
    expect(html).toContain('New page');
    expect(html).toContain('Published');
    expect(html).toContain('Draft');
    expect(html).toContain('View');
    expect(html).toContain('Edit');
    expect(html).toContain('Delete');
    expect(html).toContain('This page is linked from your navigation. Deleting it hides that link on the storefront. Continue?');
    expect(html).toContain('Delete this page?');
    expect(html).not.toContain('此页面已被导航引用');
    expect(html.match(/No Chinese version/g)).toHaveLength(1);
  });

  it('localizes the empty state for both languages', async () => {
    mocks.listPages.mockResolvedValue([]);
    const zh = await render(PagesIndex, { path: '/admin/pages', locale: 'zh-CN' });
    expect(zh).toContain('还没有页面。');
    expect(zh).not.toContain('No pages yet.');

    const en = await render(PagesIndex, { path: '/admin/pages', locale: 'en' });
    expect(en).toContain('No pages yet.');
  });
});

describe('page editor', () => {
  it('localizes labels, layout presets, toolbar titles and placeholder for zh-CN', async () => {
    const html = await render(EditPage, {
      path: `/admin/pages/${PAGE_PUBLIC_ID}/edit`,
      params: { id: PAGE_PUBLIC_ID },
      locale: 'zh-CN',
    });
    expect(html).toContain('编辑页面');
    expect(html).toContain('简体中文内容');
    expect(html).toContain('中文标题');
    expect(html).toContain('中文正文（Markdown）');
    expect(html).toContain('版式');
    expect(html).toContain('编辑风格');
    expect(html).toContain('窄栏、标题居中。适合“关于”与品牌故事页面。');
    expect(html).toContain('标准');
    expect(html).toContain('宽幅');
    expect(html).toContain('已发布');
    expect(html).toContain('保存');
    expect(html).toContain('图片');
    expect(html).toContain('## 章节标题');
    expect(html).toContain('data-stub="media-picker">图片<');
    expect(html).not.toContain('Simplified Chinese content');
    expect(html).not.toContain('>Editorial<');
    expect(html).not.toContain('>Publish');
    expect(html).not.toContain('## A section heading');
    // Merchant content is untouched.
    expect(html).toContain('About Kailash');
    expect(html).toContain('# Our story');
    // The fixture body opens with an h1, so the duplicate-h1 hint shows.
    expect(html).toContain('正文里有一级标题');
  });

  it('keeps English labels and presets for en', async () => {
    const html = await render(EditPage, {
      path: `/admin/pages/${PAGE_PUBLIC_ID}/edit`,
      params: { id: PAGE_PUBLIC_ID },
      locale: 'en',
    });
    expect(html).toContain('Edit page');
    expect(html).toContain('Simplified Chinese content');
    expect(html).toContain('Chinese title');
    expect(html).toContain('Layout');
    expect(html).toContain('Editorial');
    expect(html).toContain('Standard');
    expect(html).toContain('Wide');
    expect(html).toContain('Published');
    expect(html).toContain('Save');
    expect(html).toContain('## A section heading');
    expect(html).not.toContain('编辑页面');
    expect(html).not.toContain('简体中文内容');
  });

  it('shows the saved confirmation in the active language', async () => {
    const zh = await render(EditPage, {
      path: `/admin/pages/${PAGE_PUBLIC_ID}/edit?saved=1`,
      params: { id: PAGE_PUBLIC_ID },
      locale: 'zh-CN',
    });
    expect(zh).toContain('已保存。');
    expect(zh).not.toContain('>Saved.<');

    const en = await render(EditPage, {
      path: `/admin/pages/${PAGE_PUBLIC_ID}/edit?saved=1`,
      params: { id: PAGE_PUBLIC_ID },
      locale: 'en',
    });
    expect(en).toContain('Saved.');
  });
});
