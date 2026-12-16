import type { Locale } from '../i18n/locale.ts';

export interface LocalizedPageSource {
  title: string;
  title_zh: string | null;
  body_markdown: string;
  body_markdown_zh: string | null;
}

export interface LocalizedPageContent {
  title: string;
  bodyMarkdown: string;
}

/**
 * The page content for the requested language, falling back to the English
 * source per field. Empty strings are treated as absent translations so an
 * editor that clears a field returns the storefront to the source text.
 */
export function localizedPage(
  page: LocalizedPageSource,
  locale: Locale,
): LocalizedPageContent {
  if (locale !== 'zh-CN') return { title: page.title, bodyMarkdown: page.body_markdown };
  const titleZh = page.title_zh?.trim();
  const bodyZh = page.body_markdown_zh?.trim();
  return {
    title: titleZh || page.title,
    bodyMarkdown: bodyZh ? page.body_markdown_zh! : page.body_markdown,
  };
}
