import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { assign } from '../../../features/product-story/db';
import { invalidateCacheTags } from '../../../features/cache/purge';
import { CACHE_TAG } from '../../../features/cache/tags';
import { cacheWarningCodes, withAdminWarnings } from '../../../features/admin/notices';
import { formError, localized, localeFromCookie } from '../../../features/i18n/locale';
export const POST: APIRoute = async ({request,redirect,cookies}) => {
 const locale=localeFromCookie(cookies.get('locale')?.value);
 const f=await request.formData();
 const product=await env.DB.prepare('SELECT id,public_id FROM products WHERE public_id=?').bind(String(f.get('product'))).first<{id:number;public_id:string}>();
 if(!product) return new Response(localized(locale,'Not found','未找到'),{status:404});
 const path=`/admin/products/${product.public_id}/edit`;
 try { await assign(env.DB,product.id,f.getAll('story_id').map(Number)); }
 catch { return redirect(`${path}?error=${encodeURIComponent(formError(locale,'Invalid or duplicate stories.'))}#story-blocks`,303); }
 const cache=await invalidateCacheTags([CACHE_TAG.catalog]);
 return redirect(withAdminWarnings(path,cacheWarningCodes(cache.status))+'#story-blocks',303);
};
