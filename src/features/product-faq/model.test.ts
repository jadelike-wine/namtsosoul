import {describe,it,expect} from 'vitest';
import {parseFaq,validIds,localizeFaq} from './model';
import {renderMarkdown} from '../pages/markdown';
import {latestSearch} from '../admin/remoteSearch';
const form=()=>{const f=new FormData();for(const [k,v] of Object.entries({name:'Test',question:'Question?',answer_markdown:'**Answer**',category:'cultural',enabled:'on'}))f.set(k,v);return f;};
describe('FAQ validation and rendering',()=>{
 it('requires real content and a known category',()=>{const f=form();expect(parseFaq(f).enabled).toBe(1);f.delete('enabled');expect(parseFaq(f).enabled).toBe(0);f.set('category','constructor');expect(()=>parseFaq(f)).toThrow();f.set('category','general');f.set('answer_markdown',' ');expect(()=>parseFaq(f)).toThrow();});
 it('rejects malformed or duplicate associations',()=>{for(const ids of [[1,1],[0],[-1],[1.2],['bad'],Array.from({length:201},(_,i)=>i+1)])expect(()=>validIds(ids)).toThrow();expect(validIds(['2','1'])).toEqual([2,1]);});
 it('uses complete translations and falls back to English',()=>{const f={...parseFaq(form()),id:1};expect(localizeFaq(f,true).question).toBe('Question?');f.question_zh='问题';expect(localizeFaq(f,true).question).toBe('Question?');f.answer_markdown_zh='答案';expect(localizeFaq(f,true)).toEqual({question:'问题',answer:'答案'});expect(localizeFaq(f).question).toBe('Question?');});
 it('renders Markdown with the existing XSS protection',()=>{const html=renderMarkdown('<script>alert(1)</script>\n\n**Safe** [link](javascript:alert(1))');expect(html).not.toContain('<script>');expect(html).not.toContain('href="javascript:');expect(html).toContain('<strong>Safe</strong>');});
});
describe('remote search request order',()=>{
 it('discards stale results and stale errors',async()=>{const search=latestSearch();const results:string[]=[];let resolve!:(s:string)=>void;const old=search.run(()=>new Promise<string>(r=>resolve=r),s=>results.push(s),()=>results.push('error'));await search.run(async()=> 'new',s=>results.push(s),()=>results.push('error'));resolve('old');await old;expect(results).toEqual(['new']);});
 it('cancels during debounce/close and permits retry after failure',async()=>{const search=latestSearch();let resolve!:(s:string)=>void;const results:string[]=[];const pending=search.run(()=>new Promise<string>(r=>resolve=r),s=>results.push(s),()=>results.push('error'));search.cancel();resolve('old');await pending;await search.run(async()=>{throw new Error();},()=>{},()=>results.push('error'));await search.run(async()=> 'retry',s=>results.push(s),()=>{});expect(results).toEqual(['error','retry']);});
});
