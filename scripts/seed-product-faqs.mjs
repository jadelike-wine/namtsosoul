import {spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {faqs,slug,seedKey} from './product-faq-seed.mjs';

// A durable receipt prevents reruns from restoring deliberately unlinked/deleted FAQs.
export function seedSql(){
 const quote=s=>`'${String(s).replaceAll("'","''")}'`;
 const pending=`NOT EXISTS(SELECT 1 FROM product_faq_seed_runs WHERE seed_key=${quote(seedKey)})`;
 return faqs.map(([category,question,answer,questionZh,answerZh],i)=>{
  const key=quote(`${seedKey}-${i+1}`);
  return `INSERT INTO product_faqs(seed_key,name,question,answer_markdown,question_zh,answer_markdown_zh,category)
   SELECT ${[`${seedKey}-${i+1}`,`Sacred Protection · ${i+1}`,question,answer,questionZh,answerZh,category].map(quote).join(',')}
   WHERE EXISTS(SELECT 1 FROM products WHERE slug=${quote(slug)}) AND ${pending} ON CONFLICT(seed_key) DO NOTHING;
   INSERT INTO product_faq_assignments(product_id,faq_id,position)
   SELECT p.id,f.id,COALESCE((SELECT MAX(position)+1 FROM product_faq_assignments WHERE product_id=p.id),0)
   FROM products p,product_faqs f WHERE p.slug=${quote(slug)} AND f.seed_key=${key} AND ${pending}
   ON CONFLICT(product_id,faq_id) DO NOTHING;`;
 }).join('\n')+`\nINSERT INTO product_faq_seed_runs(seed_key) SELECT ${quote(seedKey)} WHERE EXISTS(SELECT 1 FROM products WHERE slug=${quote(slug)}) ON CONFLICT(seed_key) DO NOTHING;`;
}
export async function seedDb(db){
 const p=await db.prepare('SELECT id FROM products WHERE slug=?').bind(slug).first();
 if(!p)throw new Error(`Target product not found: ${slug}`);
 // Each statement is simple DML; one D1 batch commits the entire seed or none of it.
 await db.batch(seedSql().split(';').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(import.meta.filename)){
 const args=process.argv.slice(2);const remote=args.includes('--remote');
 const persist=args.indexOf('--persist-to');
 if(args.some((a,i)=>!['--local','--remote','--persist-to'].includes(a)&&i!==persist+1))throw new Error('Usage: node scripts/seed-product-faqs.mjs --local|--remote [--persist-to path]');
 if(!remote&&!args.includes('--local'))throw new Error('Choose --local or --remote explicitly');
 if(remote&&args.includes('--local'))throw new Error('Choose one environment');
 if(persist>=0&&(!args[persist+1]||args[persist+1].startsWith('--')))throw new Error('--persist-to requires a path');
 const command=['node_modules/wrangler/bin/wrangler.js','d1','execute','DB',remote?'--remote':'--local',...(persist>=0?['--persist-to',args[persist+1]]:[])];
 const preflight=spawnSync(process.execPath,[...command,'--command',`SELECT id FROM products WHERE slug='${slug}'`,'--json'],{encoding:'utf8',windowsHide:true});
 if(preflight.status!==0)throw new Error(preflight.stderr||'Unable to read target product');
 if(!JSON.parse(preflight.stdout)[0]?.results?.length)throw new Error(`Target product not found: ${slug}. No FAQ data written.`);
 {
  // Wrangler sends this SQL file as one D1 import. It contains no product updates.
  const dir=await mkdtemp(join(tmpdir(),'faq-seed-'));
  try{const file=join(dir,'seed.sql');await writeFile(file,seedSql());
   const result=spawnSync(process.execPath,[...command,'--file',file],{stdio:'inherit',windowsHide:true});process.exitCode=result.status??1;
  }finally{await rm(dir,{recursive:true,force:true});}
 }
}
