/**
 * Admin content hints for pages (page-menu / content audit remainders):
 * which pages still fall back to English for Chinese shoppers, and whether
 * a body carries its own top-level heading on top of the page title.
 */

/** True when either Chinese field is blank, so zh shoppers see English. */
export function missingChineseVersion(page: {
  title_zh: string | null;
  body_markdown_zh: string | null;
}): boolean {
  return !page.title_zh?.trim() || !page.body_markdown_zh?.trim();
}

/**
 * True when the Markdown body contains an ATX h1 (`# …`). The storefront
 * already renders the page title as the h1, so a body h1 gives the page two
 * top-level headings. Lines inside fenced code blocks are examples, not
 * headings, and `##` section headings (the toolbar's H2) never match.
 */
export function bodyHasH1(markdown: string | null | undefined): boolean {
  if (!markdown) return false;
  let inFence = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && /^#(\s|$)/.test(line)) return true;
  }
  return false;
}

/** Bilingual admin warning shown when a page body carries its own h1. */
export function bodyH1Warning(zh: boolean): string {
  return zh
    ? '正文里有一级标题（# 开头）：前台已用页面标题作一级标题，正文再写一个会出现两个一级标题。建议把正文标题改成二级（## 开头）。'
    : 'The body contains a top-level heading (starting with #): the storefront already renders the page title as the h1, so this gives the page two. Use ## for body headings instead.';
}

/**
 * Footer truncation warning (audit 32): every published page auto-enters
 * the footer, capped at MAX_FOOTER_PAGE_LINKS by title — past the cap new
 * pages silently never appear. Null when everything fits.
 */
export function footerTruncationWarning(
  publishedCount: number,
  cap: number,
  zh: boolean,
): string | null {
  if (publishedCount <= cap) return null;
  const hidden = publishedCount - cap;
  return zh
    ? `已发布 ${publishedCount} 个页面，页脚最多显示 ${cap} 个（按标题排序）：有 ${hidden} 个页面不会出现在页脚。需要顾客找到的页面请同时加入导航菜单。`
    : `${publishedCount} pages are published but the footer shows at most ${cap} (by title): ${hidden} page(s) will not appear in the footer. Add pages shoppers must find to the navigation menu as well.`;
}

/** Published with a blank English body: shoppers land on "no content yet". */
export function emptyPublishedBody(page: {
  published: number;
  body_markdown: string | null;
}): boolean {
  return page.published !== 0 && !page.body_markdown?.trim();
}

/**
 * "Last updated" line for the storefront page (audit 32): policy changes
 * were invisible to shoppers because updated_at only reached the sitemap
 * and admin. Null for an unparseable timestamp — never invent a date.
 */
export function pageUpdatedLabel(
  updatedAt: string | null | undefined,
  zh: boolean,
): { label: string; iso: string } | null {
  if (!updatedAt) return null;
  const date = new Date(`${updatedAt.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return null;
  const formatted = new Intl.DateTimeFormat(zh ? 'zh-CN' : 'en-US', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(date);
  return {
    label: zh ? `最后更新：${formatted}` : `Last updated ${formatted}`,
    iso: date.toISOString().slice(0, 10),
  };
}
