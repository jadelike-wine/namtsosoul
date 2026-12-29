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
