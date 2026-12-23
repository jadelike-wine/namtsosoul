import type {APIRoute} from 'astro';
import {env} from 'cloudflare:workers';
import {assignmentStatements} from '../../../features/product-faq/db';
import {invalidateCacheTags} from '../../../features/cache/purge';
import {CACHE_TAG} from '../../../features/cache/tags';
import {cacheWarningCodes,withAdminWarnings} from '../../../features/admin/notices';
import {localeFromCookie,localized} from '../../../features/i18n/locale';
export const POST:APIRoute=async({request,redirect,cookies})=>{
 const locale=localeFromCookie(cookies.get('locale')?.value);
 const f=await request.formData();const p=await env.DB.prepare('SELECT id,public_id FROM products WHERE public_id=?').bind(String(f.get('product'))).first<{id:number;public_id:string}>();
 if(!p)return new Response(localized(locale,'Not found.','未找到。'),{status:404});
 const path=`/admin/products/${p.public_id}/edit`;
 try{await env.DB.batch(assignmentStatements(env.DB,p.id,f.getAll('faq_id').map(Number)));}
 catch{return redirect(`${path}?error=${encodeURIComponent('Invalid FAQs. Reload and try again.')}#product-faqs`,303);}
 const cache=await invalidateCacheTags([CACHE_TAG.catalog]);
 return redirect(withAdminWarnings(path,cacheWarningCodes(cache.status))+'#product-faqs',303);
};
