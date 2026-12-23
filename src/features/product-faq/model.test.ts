import {describe,it,expect} from 'vitest';
import {parseFaq,validIds,localizeFaq,categoryLabel,categoryKeysMatching} from './model';
import {formError} from '../i18n/locale';
import {renderMarkdown} from '../pages/markdown';
import {latestSearch} from '../admin/remoteSearch';
const form=()=>{const f=new FormData();for(const [k,v] of Object.entries({name:'Test',question:'Question?',answer_markdown:'**Answer**',category:'cultural',enabled:'on'}))f.set(k,v);return f;};
describe('FAQ validation and rendering',()=>{
 it('requires real content and a known category',()=>{const f=form();expect(parseFaq(f).enabled).toBe(1);f.delete('enabled');expect(parseFaq(f).enabled).toBe(0);f.set('category','constructor');expect(()=>parseFaq(f)).toThrow();f.set('category','general');f.set('answer_markdown',' ');expect(()=>parseFaq(f)).toThrow();});
 it('rejects malformed or duplicate associations',()=>{for(const ids of [[1,1],[0],[-1],[1.2],['bad'],Array.from({length:201},(_,i)=>i+1)])expect(()=>validIds(ids)).toThrow();expect(validIds(['2','1'])).toEqual([2,1]);});
 it('uses complete translations and falls back to English',()=>{const f={...parseFaq(form()),id:1};expect(localizeFaq(f,true).question).toBe('Question?');f.question_zh='问题';expect(localizeFaq(f,true).question).toBe('Question?');f.answer_markdown_zh='答案';expect(localizeFaq(f,true)).toEqual({question:'问题',answer:'答案'});expect(localizeFaq(f).question).toBe('Question?');});
 it('renders Markdown with the existing XSS protection',()=>{const html=renderMarkdown('<script>alert(1)</script>\n\n**Safe** [link](javascript:alert(1))');expect(html).not.toContain('<script>');expect(html).not.toContain('href="javascript:');expect(html).toContain('<strong>Safe</strong>');});
});
describe('FAQ validation messages and localized labels',()=>{
 it('throws canonical English messages with no pre-joined translations',()=>{
  const required=form();required.set('name','');
  expect(()=>parseFaq(required)).toThrow('Name, question and answer are required.');
  const tooLong=form();tooLong.set('question','x'.repeat(501));
  expect(()=>parseFaq(tooLong)).toThrow('Text is too long.');
  const category=form();category.set('category','unknown');
  expect(()=>parseFaq(category)).toThrow('Invalid category.');
  expect(()=>validIds([1,1])).toThrow('Invalid or duplicate associations.');
 });
 it('translates the known module errors through the shared formError dictionary',()=>{
  for(const [message,zh] of [
   ['Name, question and answer are required.','名称、问题及答案必填。'],
   ['Text is too long.','文案过长。'],
   ['Invalid category.','分类无效。'],
   ['Invalid or duplicate associations.','关联无效或重复。'],
   ['Use up to 12 media images per FAQ.','每个 FAQ 最多引用 12 张图片。'],
   ['Confirm deletion.','请确认删除。'],
   ['Assignments changed. Reload and confirm again.','关联已变化，请刷新后重新确认。'],
   ['Invalid action.','无效操作。'],
   ['FAQ not found.','未找到该 FAQ。'],
   ['Unable to save. A product may have been removed. Reload and try again.','保存失败，商品可能已被移除，请刷新后重试。'],
  ] as const) {
   expect(formError('zh-CN',message)).toBe(zh);
   expect(formError('en',message)).toBe(message);
  }
  // Unknown runtime errors keep their original text.
  expect(formError('zh-CN','SQLITE_CONSTRAINT: something new')).toBe('SQLITE_CONSTRAINT: something new');
 });
 it('localizes category display labels while category search matches both languages by internal key',()=>{
  expect(categoryLabel('en','cultural')).toBe('Cultural Symbolism');
  expect(categoryLabel('en','materials')).toBe('Materials & Craftsmanship');
  expect(categoryLabel('zh-CN','cultural')).toBe('文化寓意');
  expect(categoryLabel('zh-CN','materials')).toBe('材质与工艺');
  expect(categoryLabel('zh-CN','custom')).toBe('custom');
  expect(categoryKeysMatching('Cultural')).toContain('cultural');
  expect(categoryKeysMatching('文化')).toContain('cultural');
  expect(categoryKeysMatching('材质')).toEqual(['materials']);
  expect(categoryKeysMatching('care')).toContain('care');
  expect(categoryKeysMatching('')).toHaveLength(6);
 });
});
describe('remote search request order',()=>{
 it('discards stale results and stale errors',async()=>{const search=latestSearch();const results:string[]=[];let resolve!:(s:string)=>void;const old=search.run(()=>new Promise<string>(r=>resolve=r),s=>results.push(s),()=>results.push('error'));await search.run(async()=> 'new',s=>results.push(s),()=>results.push('error'));resolve('old');await old;expect(results).toEqual(['new']);});
 it('cancels during debounce/close and permits retry after failure',async()=>{const search=latestSearch();let resolve!:(s:string)=>void;const results:string[]=[];const pending=search.run(()=>new Promise<string>(r=>resolve=r),s=>results.push(s),()=>results.push('error'));search.cancel();resolve('old');await pending;await search.run(async()=>{throw new Error();},()=>{},()=>results.push('error'));await search.run(async()=> 'retry',s=>results.push(s),()=>{});expect(results).toEqual(['error','retry']);});
});
