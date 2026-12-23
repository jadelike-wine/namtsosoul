import { formError, type Locale } from '../i18n/locale.ts';

/**
 * Localize errors shown by the story admin screens.
 *
 * Shared validation text lives in `formError`. The read-path errors below are
 * only raised by the stored product-story document, so they stay next to the
 * product-story feature. Unknown text is left untouched, matching formError's
 * contract for unfamiliar messages.
 */
const storedStoryChinese: Record<string, string> = {
  'The stored story configuration is too large.': '已保存的故事配置过大。',
  'The stored story configuration is not valid JSON.': '已保存的故事配置不是有效的 JSON。',
  'The stored story configuration is not an object.': '已保存的故事配置不是对象。',
  'The stored story configuration is malformed.': '已保存的故事配置格式错误。',
  'The stored story configuration has too many blocks.': '已保存的故事配置包含过多区块。',
};

export function storyAdminError(locale: Locale, message: string): string {
  const known = formError(locale, message);
  if (locale !== 'zh-CN' || known !== message) return known;
  if (Object.hasOwn(storedStoryChinese, message)) return storedStoryChinese[message]!;
  const version = /^Unsupported story schema version (.+)\.$/.exec(message);
  if (version) return `不支持的已保存故事配置版本：${version[1]}。`;
  return message;
}
