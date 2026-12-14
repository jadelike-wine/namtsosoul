import { describe, expect, it } from 'vitest';
import {
  adminWarnings,
  cacheWarningCodes,
  parseAdminWarnings,
  withAdminWarnings,
  type AdminWarningCode,
} from './notices';

describe('admin write warnings', () => {
  it('reads a single, repeated, and comma-separated code', () => {
    expect(parseAdminWarnings('?warn=cache-not-refreshed')).toEqual(['cache-not-refreshed']);
    expect(parseAdminWarnings('?warn=cache-not-refreshed&warn=created-without-file')).toEqual([
      'cache-not-refreshed',
      'created-without-file',
    ]);
    expect(parseAdminWarnings('warn=cache-not-refreshed,created-without-categories')).toEqual([
      'cache-not-refreshed',
      'created-without-categories',
    ]);
  });

  it('drops unknown codes instead of breaking the page', () => {
    expect(parseAdminWarnings('?warn=<script>&warn=nope')).toEqual([]);
    expect(parseAdminWarnings('?warn=cache-not-refreshed,nope')).toEqual(['cache-not-refreshed']);
  });

  it('de-duplicates so one failure does not print twice', () => {
    expect(parseAdminWarnings('?warn=cache-not-refreshed,cache-not-refreshed')).toEqual([
      'cache-not-refreshed',
    ]);
  });

  it('appends codes without dropping existing query parameters', () => {
    expect(withAdminWarnings('/admin/products?page=2&sort=name', ['cache-not-refreshed'])).toBe(
      '/admin/products?page=2&sort=name&warn=cache-not-refreshed',
    );
  });

  it('merges with codes already on the target and keeps a single warn parameter', () => {
    const href = withAdminWarnings('/admin/products?warn=created-without-file&page=2', [
      'cache-not-refreshed',
    ]);
    expect(href).toBe(
      '/admin/products?page=2&warn=created-without-file%2Ccache-not-refreshed',
    );
  });

  it('returns the target untouched when there is nothing to warn about', () => {
    expect(withAdminWarnings('/admin/products?page=2', [])).toBe('/admin/products?page=2');
  });

  it('only warns when caching is on AND the purge failed', () => {
    // 'skipped' means this Worker stores no cached responses — nothing to clear,
    // so a success banner is the honest outcome.
    expect(cacheWarningCodes('skipped')).toEqual([]);
    expect(cacheWarningCodes('purged')).toEqual([]);
    expect(cacheWarningCodes('failed')).toEqual(['cache-not-refreshed']);
  });

  // The copy is the user-facing contract of this fix: it must say the write
  // HAPPENED, that the cache is what failed, and that retrying the mutation is
  // the wrong response.
  it('tells the merchant the write landed, the cache did not, and not to retry', () => {
    const [warning] = adminWarnings('?warn=cache-not-refreshed');
    expect(warning.title).toMatch(/saved/i);
    const detail = warning.detail.join(' ');
    expect(detail).toMatch(/saved in the database/i);
    expect(detail).toMatch(/not rolled back/i);
    expect(detail).toMatch(/cache/i);
    expect(detail).toMatch(/Do not save this again/i);
    expect(detail).toMatch(/10 minutes/i);
    expect(detail).toMatch(/workers_cache_purge_failed/);
  });

  it('never claims a partial create was complete', () => {
    const codes: AdminWarningCode[] = ['created-without-file', 'created-without-categories'];
    for (const warning of adminWarnings(`?warn=${codes.join(',')}`)) {
      expect(warning.title).toMatch(/^Product created, but/);
      expect(warning.detail.join(' ')).toMatch(/do not create the product a second time/i);
    }
  });

  it('describes update-path gaps as saved but incomplete', () => {
    for (const warning of adminWarnings('?warn=saved-without-file,saved-without-image')) {
      expect(warning.title).toMatch(/^Product saved, but/);
      expect(warning.detail.join(' ')).toMatch(/do not re-enter the rest of the form/i);
    }
  });
});

it('renders committed-write warnings in Chinese without changing their meaning', () => {
  const [warning] = adminWarnings('?warn=created-without-file', 'zh-CN');
  expect(warning.title).toBe('商品已创建，但下载文件未保存');
  expect(warning.detail.join('')).toContain('不要重复创建');
});
