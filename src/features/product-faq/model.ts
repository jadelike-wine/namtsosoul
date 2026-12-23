import { type Locale } from '../i18n/locale.ts';

/** Internal category keys and their canonical (English) display names. */
export const CATEGORIES = {
  cultural: 'Cultural Symbolism',
  materials: 'Materials & Craftsmanship',
  care: 'Wearing & Care',
  sizing: 'Sizing & Fit',
  gifting: 'Gifting',
  general: 'General',
} as const;
export type FaqCategory = keyof typeof CATEGORIES;

const CATEGORY_LABELS_ZH: Record<FaqCategory, string> = {
  cultural: '文化寓意',
  materials: '材质与工艺',
  care: '佩戴与保养',
  sizing: '尺寸与适配',
  gifting: '礼物与赠送',
  general: '通用问题',
};

/** Localized display label for a system category; unknown stored values stay visible. */
export function categoryLabel(locale: Locale, category: string): string {
  if (!Object.hasOwn(CATEGORIES, category)) return category;
  const key = category as FaqCategory;
  return locale === 'zh-CN' ? CATEGORY_LABELS_ZH[key] : CATEGORIES[key];
}

/**
 * Internal category keys whose English or Chinese label matches the term.
 * Search matches both languages so a merchant typing either label still finds
 * the same category, regardless of the current interface language.
 */
export function categoryKeysMatching(search: string): FaqCategory[] {
  const term = search.trim().toLowerCase();
  return (Object.keys(CATEGORIES) as FaqCategory[]).filter(
    (key) => CATEGORIES[key].toLowerCase().includes(term) || CATEGORY_LABELS_ZH[key].toLowerCase().includes(term),
  );
}

export const fields = ['name','question','question_zh','answer_markdown','answer_markdown_zh','category','enabled'] as const;
export interface Faq {
  id:number; name:string; question:string; question_zh:string; answer_markdown:string;
  answer_markdown_zh:string; category:keyof typeof CATEGORIES; enabled:number; created_at?:string; updated_at?:string;
}
export function parseFaq(form:FormData):Omit<Faq,'id'> {
  const value = Object.fromEntries(fields.filter(k=>k!=='enabled').map(k=>[k,String(form.get(k)??'').trim()]));
  for(const key of ['name','question','answer_markdown']) if(!value[key]) throw new Error('Name, question and answer are required.');
  for(const [key,text] of Object.entries(value)) if(text.length>(key.startsWith('answer_')?30000:500)) throw new Error('Text is too long.');
  if(!Object.hasOwn(CATEGORIES,value.category)) throw new Error('Invalid category.');
  return {...value,enabled:form.has('enabled')?1:0} as Omit<Faq,'id'>;
}
export function validIds(values:unknown[], max=200):number[] {
  const ids=values.map(Number);
  if(ids.length>max || ids.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(ids).size!==ids.length) throw new Error('Invalid or duplicate associations.');
  return ids;
}
export function localizeFaq(f:Faq,zh=false) {
  // A partial translation falls back as a pair, keeping the question and answer coherent.
  return zh&&f.question_zh.trim()&&f.answer_markdown_zh.trim()
    ? {question:f.question_zh,answer:f.answer_markdown_zh} : {question:f.question,answer:f.answer_markdown};
}
