import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('date display follows the interface locale', () => {
  it('formatDate accepts a locale and maps zh-CN to Intl zh-CN', () => {
    const config = read('../../config.ts');
    expect(config).toContain("locale: string = 'en'");
    expect(config).toContain("locale === 'zh-CN' ? 'zh-CN' : 'en-US'");
  });

  it('account and admin call sites pass their locale through', () => {
    expect(read('../../pages/account/index.astro')).toContain('timeZone, locale)');
    for (const page of [
      '../../pages/admin/orders/index.astro',
      '../../pages/admin/orders/[id].astro',
      '../../pages/admin/customers/index.astro',
      '../../pages/admin/customers/[email].astro',
    ]) {
      expect(read(page)).toContain("adminChinese ? 'zh-CN' : 'en'");
    }
  });

  it('admin list dates use the store time zone, not Worker UTC', () => {
    expect(read('../../pages/admin/pages/index.astro')).toContain('Astro.locals.settings?.timeZone');
    expect(read('../../pages/admin/media/index.astro')).toContain('Astro.locals.settings?.timeZone');
  });
});
