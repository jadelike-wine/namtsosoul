// Translate only the built-in labels; merchant-written titles remain their own copy.
const brandValueCopy: Record<string, { en: string; zh: string }> = {
  'SACRED HERITAGE': { en: 'SACRED HERITAGE', zh: '神圣传承' },
  '01 — SACRED HERITAGE': { en: 'SACRED HERITAGE', zh: '神圣传承' },
  'CRAFTED WITH SOUL': { en: 'CRAFTED WITH SOUL', zh: '匠心手作' },
  '02 — HANDCRAFTED SOUL': { en: 'CRAFTED WITH SOUL', zh: '匠心手作' },
  "NATURE'S PURITY": { en: "NATURE'S PURITY", zh: '自然纯净' },
  '03 — HONEST MATERIALS': { en: "NATURE'S PURITY", zh: '自然纯净' },
  'TIMELESS MEANING': { en: 'TIMELESS MEANING', zh: '永恒寓意' },
  '04 — TIMELESS MEANING': { en: 'TIMELESS MEANING', zh: '永恒寓意' },
};

export function brandValueTitle(title: string, zh: boolean): string {
  const copy = Object.hasOwn(brandValueCopy, title) ? brandValueCopy[title] : undefined;
  return copy ? copy[zh ? 'zh' : 'en'] : title;
}
