import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import LanguageSelector from '../../src/features/i18n/LanguageSelector.astro';

const render = async (props: {
  locale: 'en' | 'zh-CN';
  returnTo: string;
  placement?: 'footer' | 'admin';
}) => {
  const container = await AstroContainer.create();
  return container.renderToString(LanguageSelector as never, { props });
};

describe('the shared language selector', () => {
  it('is a real POST form behind a native disclosure, so it works without JavaScript', async () => {
    const html = await render({ locale: 'en', returnTo: '/search?q=tea' });

    expect(html).toContain('<details');
    expect(html).toContain('<summary');
    expect(html).toContain('method="post"');
    expect(html).toContain('action="/api/locale"');
    expect(html).toContain('name="returnTo" value="/search?q=tea"');
    // Both languages are submit buttons carrying the value the endpoint reads.
    expect(html.match(/type="submit"/g)?.length).toBe(2);
    expect(html).toContain('name="locale" value="en"');
    expect(html).toContain('name="locale" value="zh-CN"');
  });

  it('shows the interface label and the current language natively in each language', async () => {
    const en = await render({ locale: 'en', returnTo: '/' });
    const zh = await render({ locale: 'zh-CN', returnTo: '/' });

    expect(en).toContain('Language');
    expect(en).toContain('English');
    expect(en).toContain('简体中文');
    expect(en).toMatch(/value="en"[^>]*aria-current="true"/);
    expect(en).not.toMatch(/value="zh-CN"[^>]*aria-current="true"/);

    expect(zh).toContain('语言');
    expect(zh).toContain('简体中文');
    expect(zh).toContain('English');
    expect(zh).toContain('aria-label="选择语言"');
    expect(zh).toMatch(/value="zh-CN"[^>]*aria-current="true"/);
    expect(zh).not.toMatch(/value="en"[^>]*aria-current="true"/);
  });

  it('keeps the admin sidebar placement distinct from the footer’s upward menu', async () => {
    const footer = await render({ locale: 'en', returnTo: '/cart', placement: 'footer' });
    const admin = await render({ locale: 'en', returnTo: '/admin/navigation', placement: 'admin' });

    expect(footer).toContain('data-language-placement="footer"');
    expect(footer).toContain('bottom-full');
    expect(footer).not.toContain('top-full');

    expect(admin).toContain('data-language-placement="admin"');
    expect(admin).toContain('top-full');
    expect(admin).not.toContain('bottom-full');
    expect(admin).toContain('name="returnTo" value="/admin/navigation"');
  });
});
