import type {APIRoute} from 'astro';
import {env} from 'cloudflare:workers';
import {validIds} from '../../../features/product-faq/model';
export const GET:APIRoute=async({url})=>{
 try{const exclude=validIds((url.searchParams.get('exclude')||'').split(',').filter(Boolean));
  const pattern=`%${(url.searchParams.get('q')??'').slice(0,200).replace(/[\\%_]/g,'\\$&')}%`;
  const {results}=await env.DB.prepare("SELECT id,public_id,name FROM products WHERE name LIKE ? ESCAPE '\\' AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY name,id LIMIT 20").bind(pattern,JSON.stringify(exclude)).all<{id:number;public_id:string;name:string}>();
  return Response.json({items:results.map(p=>({id:p.id,label:p.name,meta:'Product / 商品',href:`/admin/products/${p.public_id}/edit#product-faqs`}))},{headers:{'cache-control':'private, no-store'}});
 }catch{return Response.json({error:'Invalid search'},{status:400});}
};
