import type {APIRoute} from 'astro';
import {env} from 'cloudflare:workers';
import {searchFaqs,saveFaq} from '../../../features/product-faq/db';
import {CATEGORIES,parseFaq,validIds} from '../../../features/product-faq/model';
import {getConfig} from '../../../config';
import {invalidateCacheTags} from '../../../features/cache/purge';
import {CACHE_TAG} from '../../../features/cache/tags';
export const GET:APIRoute=async({url})=>{
 try {
  const exclude=validIds((url.searchParams.get('exclude')||'').split(',').filter(Boolean));
  const result=await searchFaqs(env.DB,{q:url.searchParams.get('q')??'',enabled:'1',exclude});
  return Response.json({items:result.items.map(f=>({id:f.id,label:f.question,meta:`${CATEGORIES[f.category]} · Enabled / 启用`,href:`/admin/product-faqs?id=${f.id}`}))},{headers:{'cache-control':'private, no-store'}});
 }catch{return Response.json({error:'Invalid search'},{status:400});}
};
export const POST:APIRoute=async({request})=>{
 try{const value=parseFaq(await request.formData());const id=await saveFaq(env.DB,null,value,undefined,getConfig().images.baseUrl);
  const cache=await invalidateCacheTags([CACHE_TAG.catalog]);
  return Response.json({item:{id,label:value.question,meta:`${CATEGORIES[value.category]} · ${value.enabled?'Enabled / 启用':'Disabled / 禁用'}`,href:`/admin/product-faqs?id=${id}`},cacheStatus:cache.status},{status:201});
 }catch(e){return Response.json({error:e instanceof Error&&!e.message.includes('D1_')?e.message:'Unable to create FAQ'},{status:400});}
};
