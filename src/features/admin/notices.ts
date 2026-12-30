/**
 * Admin write outcomes that the merchant has to know about, carried in the URL
 * of the redirect that follows a POST.
 *
 * WHY a URL parameter: admin mutations are plain HTML form posts that answer
 * with a 303. The request that failed has already committed its D1 write, so
 * the only honest options are (a) a 303 to a page that says what really
 * happened, or (b) a bare 500 that makes a completed save look like a failure —
 * which is what merchants act on by submitting the form again. (a) is the
 * progressive-enhancement path: it also works with JavaScript disabled.
 *
 * Copy lives here, next to the codes, so every screen says the same thing and a
 * test can pin it. Each message must be true for the code it belongs to: what
 * completed, and what the merchant must NOT do next.
 */

export type AdminWarningCode =
  | 'cache-not-refreshed'
  | 'created-without-file'
  | 'created-without-categories'
  | 'created-without-image'
  | 'created-without-sizes'
  | 'saved-without-sizes'
  | 'saved-without-file'
  | 'saved-without-categories'
  | 'saved-without-image'
  | 'slug-adjusted'
  | 'duplicate-sku';

/**
 * Warnings implied by a content write's cache invalidation outcome.
 *
 * A content write COMMITS in D1 before it purges, so `failed` is not a failed
 * save: it is the one case that must be surfaced, because shoppers can keep
 * seeing the previous response. `skipped` (caching off) and `purged` are both
 * honest successes. Kept here so every write path maps the outcome the same way.
 */
export function cacheWarningCodes(
  status: 'purged' | 'skipped' | 'failed',
): AdminWarningCode[] {
  return status === 'failed' ? ['cache-not-refreshed'] : [];
}

export interface AdminWarning {
  /** Short, specific headline. */
  title: string;
  /** Sentence-per-line detail. */
  detail: string[];
}

const WARNINGS: Record<AdminWarningCode, AdminWarning> = {
  'created-without-sizes': { title: 'Product created, but default sizes could not be added', detail: ['Open the product and check its sizes and inventory before selling it.'] },
  'saved-without-sizes': { title: 'Product saved, but default sizes could not be added', detail: ['Open the product and check its sizes and inventory before selling it.'] },
  // The write committed and only the cache invalidation failed. This is the
  // message that replaces the misleading generic 500.
  'cache-not-refreshed': {
    title: 'Saved, but the storefront cache was not cleared',
    detail: [
      'Your change is saved in the database and was not rolled back.',
      'Clearing the cached copy of the storefront failed, so shoppers may keep seeing the previous version for up to 10 minutes.',
      'Do not save this again to fix it — reload this page. If the storefront is still out of date after ten minutes, report workers_cache_purge_failed from the Worker logs.',
    ],
  },
  'created-without-file': {
    title: 'Product created, but its downloadable file was not saved',
    detail: [
      'The product row exists and is listed here. Its file upload failed, so the product has no deliverable yet.',
      'Open the product and upload the file again — do not create the product a second time.',
    ],
  },
  'created-without-image': {
    title: 'Product created, but its main photo was not set',
    detail: [
      'The product row and its photo are saved — the photo is in the media library and linked to this product.',
      'Promoting it to the main photo failed, so the storefront may show the product without an image.',
      'Open the product and pick the photo again — do not create the product a second time.',
    ],
  },
  'created-without-categories': {
    title: 'Product created, but its categories were not saved',
    detail: [
      'The product row exists and is listed here. Writing its category selection failed, so it may not appear under the categories you chose.',
      'Open the product and save its categories again — do not create the product a second time.',
    ],
  },
  'saved-without-categories': {
    title: 'Product saved, but its categories were not saved',
    detail: [
      'Your other changes are saved. Writing the category selection failed, so the product may not appear under the categories you chose.',
      'Save the categories again on this page — do not re-enter the rest of the form.',
    ],
  },
  'saved-without-image': {
    title: 'Product saved, but its main photo was not updated',
    detail: [
      'Your other changes are saved. The new photo is in the media library, but linking it to this product as its main photo failed.',
      'Reload this page and choose the photo again from the library — do not re-enter the rest of the form.',
    ],
  },
  'slug-adjusted': {
    title: 'Saved, but the URL slug was adjusted',
    detail: [
      'The slug you entered was already taken or needed cleaning up, so a different slug was saved.',
      'Check the product URL on this page before sharing it — links using the slug you typed will not reach this product.',
    ],
  },
  'duplicate-sku': {
    title: 'Saved, but a SKU is used more than once',
    detail: [
      'One of this product\'s variant SKUs also appears on another variant (here or on another product).',
      'Warehouse and export tools key on SKU, so duplicates can pick or ship the wrong item. Give each variant its own SKU.',
    ],
  },
  'saved-without-file': {
    title: 'Product saved, but its downloadable file was not saved',
    detail: [
      'Your other changes are saved. The file upload for this product failed.',
      'Upload the file again on this page — do not re-enter the rest of the form.',
    ],
  },
};

const ZH_WARNINGS: Record<AdminWarningCode, AdminWarning> = {
  'created-without-sizes': { title: '商品已创建，但默认尺寸未能完整添加', detail: ['请打开商品检查尺寸和库存后再销售。'] },
  'saved-without-sizes': { title: '商品已保存，但默认尺寸未能完整添加', detail: ['请打开商品检查尺寸和库存后再销售。'] },
  'cache-not-refreshed': {
    title: '已保存，但商店缓存未清除',
    detail: [
      '更改已保存到数据库，没有回滚。',
      '商店缓存清除失败，顾客可能在最多 10 分钟内继续看到旧版本。',
      '不要重复保存来解决此问题，请刷新页面。如果十分钟后商店仍未更新，请报告 Worker 日志中的 workers_cache_purge_failed。',
    ],
  },
  'created-without-file': {
    title: '商品已创建，但下载文件未保存',
    detail: ['商品记录已创建并显示在列表中。文件上传失败，商品尚无交付文件。', '请打开商品重新上传文件，不要重复创建商品。'],
  },
  'created-without-image': {
    title: '商品已创建，但主图未设置',
    detail: ['商品和图片均已保存，图片位于媒体库且已关联此商品。', '设置主图失败，商店可能显示无图商品。', '请打开商品重新选择图片，不要重复创建商品。'],
  },
  'created-without-categories': {
    title: '商品已创建，但分类未保存',
    detail: ['商品记录已创建并显示在列表中。分类保存失败，商品可能不会出现在所选分类中。', '请打开商品重新保存分类，不要重复创建商品。'],
  },
  'saved-without-categories': {
    title: '商品已保存，但分类未保存',
    detail: ['其他更改已保存。分类保存失败，商品可能不会出现在所选分类中。', '请在此页面重新保存分类，无需重新填写其他内容。'],
  },
  'saved-without-image': {
    title: '商品已保存，但主图未更新',
    detail: ['其他更改已保存。新图片已进入媒体库，但未能设为此商品的主图。', '请刷新页面并从媒体库重新选择图片，无需重新填写其他内容。'],
  },
  'slug-adjusted': {
    title: '已保存，但 URL slug 已被调整',
    detail: ['填写的 slug 已被占用或需要清理，因此保存了不同的 slug。', '分享前请核对本页的商品 URL——使用原填写 slug 的链接无法到达此商品。'],
  },
  'duplicate-sku': {
    title: '已保存，但有 SKU 重复使用',
    detail: ['此商品某个变体的 SKU 也出现在其他变体上（本商品内或另一商品）。', '仓库与导出工具以 SKU 为键，重复可能拣错或发错货。请为每个变体设置独立 SKU。'],
  },
  'saved-without-file': {
    title: '商品已保存，但下载文件未保存',
    detail: ['其他更改已保存。此商品的文件上传失败。', '请在此页面重新上传文件，无需重新填写其他内容。'],
  },
};

const CODES = Object.keys(WARNINGS) as AdminWarningCode[];

const isCode = (value: string): value is AdminWarningCode =>
  (CODES as string[]).includes(value);

/**
 * Read `?warn=` values (repeated or comma-separated) off a redirect target.
 * Unknown codes are dropped: a stale bookmark must not break an admin page.
 */
export function parseAdminWarnings(params: URLSearchParams | string): AdminWarningCode[] {
  const source = typeof params === 'string' ? new URLSearchParams(params) : params;
  const seen = new Set<AdminWarningCode>();
  for (const raw of source.getAll('warn')) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (isCode(trimmed)) seen.add(trimmed);
    }
  }
  return [...seen];
}

/** Resolve codes to display copy, in a stable order. */
export function adminWarnings(params: URLSearchParams | string, locale: 'en' | 'zh-CN' = 'en'): AdminWarning[] {
  return parseAdminWarnings(params).map((code) => locale === 'zh-CN' ? ZH_WARNINGS[code] : WARNINGS[code]);
}

/**
 * Add warning codes to a redirect target without dropping filters, sort, or an
 * existing `error`. Relative hrefs only — the admin never redirects off-origin.
 */
export function withAdminWarnings(href: string, codes: AdminWarningCode[]): string {
  if (codes.length === 0) return href;
  const url = new URL(href, 'https://admin.invalid');
  const merged = new Set([...parseAdminWarnings(url.searchParams), ...codes]);
  url.searchParams.delete('warn');
  url.searchParams.set('warn', [...merged].join(','));
  return `${url.pathname}${url.search}`;
}
