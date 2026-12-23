import { beforeEach, describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';

/**
 * Renders the Navigation admin template with only its D1 readers mocked. The
 * labels, placeholders, confirmations and picker states are what a merchant of
 * the active language actually sees; menu labels and target names are merchant
 * content and stay as recorded.
 */

const mocks = vi.hoisted(() => ({
  getMenus: vi.fn(),
  targetChoices: vi.fn(),
  listCategories: vi.fn(),
}));

vi.mock('../../layouts/AdminLayout.astro', async () => {
  const stub = await import('../pages/fixtures/AdminLayoutStub.astro');
  return { default: stub.default };
});
vi.mock('./db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./db')>();
  return { ...actual, getMenus: mocks.getMenus };
});
vi.mock('./admin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./admin')>();
  return { ...actual, targetChoices: mocks.targetChoices };
});
vi.mock('../categories/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../categories/db')>();
  return { ...actual, listCategories: mocks.listCategories };
});

import Navigation from '../../pages/admin/navigation.astro';

const menuItem = (over: Record<string, unknown> = {}) => ({
  id: 1,
  publicId: 'nav_aaaaaaaaaa',
  location: 'header',
  targetType: 'category',
  targetId: 1,
  position: 0,
  label: null,
  text: 'Apparel',
  targetName: 'Apparel',
  href: '/categories/apparel',
  available: true,
  targetExists: true,
  children: [],
  ...over,
});

const render = async (path: string, locale: 'en' | 'zh-CN') => {
  const container = await AstroContainer.create();
  return container.renderToString(Navigation as never, {
    request: new Request(`http://localhost${path}`, {
      headers: { cookie: `locale=${locale}` },
    }),
    locals: { settings: { timeZone: 'UTC', setupComplete: true, homePage: null } } as never,
  });
};

const pageOptions = Array.from({ length: 50 }, (_, i) => ({
  id: i + 1,
  public_id: `page_${String(i).padStart(10, 'a')}`,
  name: i === 0 ? 'About' : `Page ${i + 1}`,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getMenus.mockResolvedValue({
    header: [
      menuItem(),
      menuItem({
        id: 2,
        publicId: 'nav_bbbbbbbbbb',
        targetType: 'page',
        targetId: 2,
        position: 1,
        text: 'Draft notes',
        targetName: 'Draft notes',
        href: '/pages/draft-notes',
        available: false,
        targetExists: true,
      }),
      menuItem({
        id: 3,
        publicId: 'nav_cccccccccc',
        targetType: 'product',
        targetId: 1,
        position: 2,
        text: 'Company',
        targetName: 'Merino Wool Beanie',
        href: '/products/merino-wool-beanie',
      }),
    ],
    footer: [],
  });
  mocks.targetChoices.mockImplementation(async (_db: unknown, type: string) =>
    type === 'page'
      ? { options: pageOptions, remaining: 1 }
      : { options: [], remaining: 0 },
  );
  mocks.listCategories.mockResolvedValue([]);
});

describe('navigation admin language', () => {
  it('localizes controls, placeholders, picker states and warnings for zh-CN', async () => {
    const html = await render('/admin/navigation', 'zh-CN');
    expect(html).toContain('导航');
    expect(html).toContain('添加项目');
    expect(html).toContain('添加下拉子项（仅页眉）');
    expect(html).toContain('类型');
    expect(html).toContain('搜索全部');
    expect(html).toContain('标签（可选）');
    expect(html).toContain('添加到');
    expect(html).toContain('页眉');
    expect(html).toContain('页脚');
    expect(html).toContain('页面：显示 50 项，共 51 项');
    expect(html).toContain('输入以筛选；按「搜索全部」查看此范围之外的项目。');
    expect(html).toContain('默认为“About”');
    expect(html).toContain('编辑链接文本');
    expect(html).toContain('链接文本');
    expect(html).toContain('仅更改此菜单中显示的文本');
    expect(html).toContain('草稿 — 不在商店显示');
    expect(html).toContain('暂无项目。');
    expect(html).toContain('保存');
    // Type names in the select and the per-item badge are localized; the
    // merchant's own menu label and target names stay as recorded.
    expect(html).toContain('>首页<');
    expect(html).toContain('>商店<');
    expect(html).toContain('>分类<');
    expect(html).toContain('Company');
    expect(html).toContain('Draft notes');

    for (const english of [
      'Add an item',
      'Search all',
      'Edit link text',
      'Draft — hidden on the storefront',
      'No items yet.',
      'Defaults to “About”',
      'Link label',
    ]) {
      expect(html).not.toContain(english);
    }
  });

  it('keeps the English controls, placeholders and warnings for en', async () => {
    const html = await render('/admin/navigation', 'en');
    expect(html).toContain('Add an item');
    expect(html).toContain('Search all');
    expect(html).toContain('Label (optional)');
    expect(html).toContain('Add to');
    expect(html).toContain('Defaults to “About”');
    expect(html).toContain('Edit link text');
    expect(html).toContain('Draft — hidden on the storefront');
    expect(html).toContain('No items yet.');
    expect(html).toContain('pages: showing 50 of 51');
    expect(html).toContain('Type to filter; press Search all to look beyond that.');
    expect(html).not.toContain('添加项目');
    expect(html).not.toContain('搜索全部');
    expect(html).not.toContain('编辑链接文本');
  });

  it('explains an empty filtered picker and the disabled Add button in the active language', async () => {
    mocks.targetChoices.mockResolvedValue({ options: [], remaining: 0 });

    const zh = await render('/admin/navigation?target_type=page&q=nope', 'zh-CN');
    expect(zh).toContain('无匹配项');
    expect(zh).toContain('无匹配项 — 请清空或扩大搜索范围');
    expect(zh).not.toContain('No matches');

    const en = await render('/admin/navigation?target_type=page&q=nope', 'en');
    expect(en).toContain('>No matches<');
    expect(en).toContain('Nothing matches — clear or widen your search');
    expect(en).not.toContain('无匹配项');
  });
});
