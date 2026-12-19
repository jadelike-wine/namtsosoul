export const CATEGORIES = {
  cultural: 'Cultural Symbolism / 文化寓意', materials: 'Materials & Craftsmanship / 材质与工艺',
  care: 'Wearing & Care / 佩戴与保养', sizing: 'Sizing & Fit / 尺寸与适配',
  gifting: 'Gifting / 礼物与赠送', general: 'General / 通用问题',
} as const;
export const fields = ['name','question','question_zh','answer_markdown','answer_markdown_zh','category','enabled'] as const;
export interface Faq {
  id:number; name:string; question:string; question_zh:string; answer_markdown:string;
  answer_markdown_zh:string; category:keyof typeof CATEGORIES; enabled:number; created_at?:string; updated_at?:string;
}
export function parseFaq(form:FormData):Omit<Faq,'id'> {
  const value = Object.fromEntries(fields.filter(k=>k!=='enabled').map(k=>[k,String(form.get(k)??'').trim()]));
  for(const key of ['name','question','answer_markdown']) if(!value[key]) throw new Error('Name, question and answer are required / 名称、问题及答案必填');
  for(const [key,text] of Object.entries(value)) if(text.length>(key.startsWith('answer_')?30000:500)) throw new Error('Text is too long / 文案过长');
  if(!Object.hasOwn(CATEGORIES,value.category)) throw new Error('Invalid category / 分类无效');
  return {...value,enabled:form.has('enabled')?1:0} as Omit<Faq,'id'>;
}
export function validIds(values:unknown[], max=200):number[] {
  const ids=values.map(Number);
  if(ids.length>max || ids.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(ids).size!==ids.length) throw new Error('Invalid or duplicate associations / 关联无效或重复');
  return ids;
}
export function localizeFaq(f:Faq,zh=false) {
  // A partial translation falls back as a pair, keeping the question and answer coherent.
  return zh&&f.question_zh.trim()&&f.answer_markdown_zh.trim()
    ? {question:f.question_zh,answer:f.answer_markdown_zh} : {question:f.question,answer:f.answer_markdown};
}
