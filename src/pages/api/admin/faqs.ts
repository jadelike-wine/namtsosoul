import type {APIRoute} from 'astro';
import {env} from 'cloudflare:workers';
import {searchFaqs,saveFaq} from '../../../features/product-faq/db';
import {categoryLabel,parseFaq,validIds} from '../../../features/product-faq/model';
import {getConfig} from '../../../config';
import {invalidateCacheTags} from '../../../features/cache/purge';
import {CACHE_TAG} from '../../../features/cache/tags';
import {formError,localeFromCookie,localized} from '../../../features/i18n/locale';
export const GET:APIRoute=async({url,cookies})=>{
 const locale=localeFromCookie(cookies.get('locale')?.value);
 try {
  const exclude=validIds((url.searchParams.get('exclude')||'').split(',').filter(Boolean));
  const result=await searchFaqs(env.DB,{q:url.searchParams.get('q')??'',enabled:'1',exclude});
  const enabled=localized(locale,'Enabled','启用');
  return Response.json({items:result.items.map(f=>({id:f.id,label:f.question,meta:`${categoryLabel(locale,f.category)} · ${enabled}`,href:`/admin/product-faqs?id=${f.id}`}))},{headers:{'cache-control':'private, no-store'}});
 }catch{return Response.json({error:localized(locale,'Invalid search.','搜索无效。')},{status:400});}
};
export const POST:APIRoute=async({request,cookies})=>{
 const locale=localeFromCookie(cookies.get('locale')?.value);
 try{const value=parseFaq(await request.formData());const id=await saveFaq(env.DB,null,value,undefined,getConfig().images.baseUrl);
  const cache=await invalidateCacheTags([CACHE_TAG.catalog]);
  const status=value.enabled?localized(locale,'Enabled','启用'):localized(locale,'Disabled','禁用');
  return Response.json({item:{id,label:value.question,meta:`${categoryLabel(locale,value.category)} · ${status}`,href:`/admin/product-faqs?id=${id}`},cacheStatus:cache.status},{status:201});
 }catch(e){
  // Known validation messages are translated; unexpected errors stay as-is.
  const raw=e instanceof Error&&!e.message.includes('D1_')?e.message:'';
  return Response.json({error:raw?formError(locale,raw):localized(locale,'Unable to create FAQ.','创建 FAQ 失败。')},{status:400});
 }
};
