import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {saveFaq,searchFaqs,productFaqs,assignmentStatements} from '../../src/features/product-faq/db.ts';
import {seedDb} from '../../scripts/seed-product-faqs.mjs';
import {slug,faqs} from '../../scripts/product-faq-seed.mjs';
import {seedCleanStore,adminCookie,startWorker,stopWorker,freePort,postForm,request,requireRow,dumpLogs} from '../helpers/wrangler-admin.mjs';
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2026-07-20',d1Databases:['DB']}));
try{
 const db=await mf.getD1Database('DB');
 await db.exec('CREATE TABLE products(id INTEGER PRIMARY KEY,name TEXT,slug TEXT UNIQUE)');
 await db.exec('CREATE TABLE media(image_key TEXT PRIMARY KEY)');
 for(const sql of (await readFile('migrations/0007_product_faqs.sql','utf8')).split(';').filter(s=>s.trim()))await db.prepare(sql).run();
 await db.prepare('INSERT INTO products(id,name,slug) VALUES (1,?,?),(2,?,?)').bind('Target',slug,'Other','other').run();
 await seedDb(db);await seedDb(db);
 let assigned=await productFaqs(db,1);assert.equal(assigned.length,11);assert.deepEqual(assigned.map(f=>f.question),faqs.map(f=>f[1]));assert.equal((await productFaqs(db,2)).length,0);
 const first=assigned[0],second=assigned[1];
 await saveFaq(db,first.id,{...first,question:'Edited',enabled:0},[1,2]);assert.equal((await productFaqs(db,1)).length,10);assert.equal((await productFaqs(db,2)).length,0);
 await saveFaq(db,first.id,{...first,question:'Edited',enabled:1},[1,2]);assert.equal((await productFaqs(db,2))[0].question,'Edited');
 await db.batch(assignmentStatements(db,2,[second.id,first.id]));assert.deepEqual((await productFaqs(db,2)).map(f=>f.id),[second.id,first.id]);assert.equal((await productFaqs(db,1))[0].id,first.id);
 assert.throws(()=>assignmentStatements(db,2,[first.id,first.id]));
 await assert.rejects(db.prepare('INSERT INTO product_faq_assignments VALUES (1,?,0)').bind(first.id).run());
 await assert.rejects(db.batch(assignmentStatements(db,2,[999999])));assert.equal((await productFaqs(db,2)).length,2);
 await assert.rejects(saveFaq(db,first.id,{...first,question:'Must roll back'},[999999]));assert.equal((await productFaqs(db,1))[0].question,'Edited');
 const search=async(q,extra={})=>searchFaqs(db,{q,enabled:'1',...extra});
 assert.equal((await search('冷珐琅')).items.length,1);assert.ok((await search('Cultural Symbolism')).items.length>0);assert.ok((await search('Sacred Protection')).items.length>0);
 assert.equal((await search('no such question')).total,0);assert.equal((await search('Edited',{exclude:[first.id]})).total,0);
 assert.equal((await search('%')).total,0);
 await db.batch(assignmentStatements(db,1,[second.id]));await seedDb(db);assert.equal((await productFaqs(db,1)).length,1);assert.equal((await productFaqs(db,2))[1].question,'Edited');
 await db.prepare('DELETE FROM product_faqs WHERE id=?').bind(first.id).run();assert.equal((await productFaqs(db,2)).length,1);await seedDb(db);assert.equal((await search('Edited')).total,0);
 for(let i=0;i<25;i++)await saveFaq(db,null,{...first,name:`Bulk ${i}`,question:`Bulk ${i}`});assert.equal((await search('Bulk')).items.length,20);assert.equal((await search('Bulk',{page:2})).items.length,5);
 console.log('FAQ D1 integration passed: seed idempotence, CRUD, search, translations, FK rollback, sharing, per-product order, unlink, disable/enable, deletion.');
}finally{await mf.dispose();}

const stateDir=await mkdtemp(join(tmpdir(),'minshop-faqs-'));
try{
 const passwordHash=await seedCleanStore(stateDir,'faq-test-password');const cookie=await adminCookie({authSecret:'faq-test-secret',passwordHash});
 const {origin}=await startWorker({stateDir,port:await freePort(),authSecret:'faq-test-secret',label:'faqs'});
 const post=(path,fields)=>postForm(origin,path,cookie,fields);const admin=path=>request(origin,path,{headers:{cookie}});
 assert.equal((await request(origin,'/api/admin/faqs?q=Test')).status,401);assert.equal((await request(origin,'/api/admin/faq-products?q=Test')).status,401);
 await post('/api/admin/products',{name:'FAQ Test Product',price:'20',stock:'10',active:'on'});
 const product=requireRow((await admin('/admin/products')).text,'FAQ Test Product','FAQ fixture');const path=`/products/${product.slug}`;
 assert.ok(!(await request(origin,path)).text.includes('id="product-faq-heading"'));
 const value={name:'Reusable FAQ',question:'How is it woven?',question_zh:'如何编织？',answer_markdown:'<script>unsafe()</script>\n\n**Handwoven answer**',answer_markdown_zh:'中文答案',category:'materials',enabled:'on'};
 const created=await post('/api/admin/faqs',value);assert.equal(created.status,201);const id=JSON.parse(created.text).item.id;
 assert.equal((await post('/api/admin/faqs',{...value,answer_markdown:''})).status,400);
 const target=`/admin/product-faqs?id=${id}`;
 assert.equal((await post('/api/admin/faq-assignments',[['product',product.publicId],['faq_id',id]])).status,303);
 let html=(await request(origin,path)).text;assert.ok(html.includes('Handwoven answer'));assert.ok(!html.includes('<script>unsafe()'));assert.match(html,/<details[^>]*>\s*<summary/);assert.ok(!html.match(/<details[^>]*open[^>]*>\s*<summary[^>]*><h3[^>]*>How is it woven/));
 assert.ok((await request(origin,path,{headers:{cookie:'locale=zh-CN'}})).text.includes('中文答案'));
 assert.ok((await admin(`/admin/products/${product.publicId}/edit`)).text.includes('Search existing FAQs...'));
 assert.ok((await admin('/admin/product-faqs?q=Reusable')).text.includes('Reusable FAQ'));
 assert.ok(!(await admin('/admin/product-faqs?enabled=0')).text.includes('Reusable FAQ'));
 assert.equal(JSON.parse((await admin('/api/admin/faqs?q=Materials')).text).items[0].id,id);
 assert.equal(JSON.parse((await admin(`/api/admin/faqs?q=woven&exclude=${id}`)).text).items.length,0);
 assert.match((await post('/api/admin/faq-assignments',[['product',product.publicId],['faq_id',id],['faq_id',id]])).location,/error=/);
 await post(target,{_action:'toggle'});assert.ok(!(await request(origin,path)).text.includes('Handwoven answer'));assert.equal(JSON.parse((await admin('/api/admin/faqs?q=woven')).text).items.length,0);
 await post(target,{_action:'toggle'});assert.ok((await request(origin,path)).text.includes('Handwoven answer'));
 const preview=await post(target,{...value,_action:'preview',product_id:'1'});assert.equal(preview.status,200);assert.ok(preview.text.includes('product-faq-heading'));
 assert.ok((await post(target,{_action:'delete',count:'1'})).text.includes('Confirm deletion'));
 assert.ok((await post(target,{_action:'delete',count:'0',confirm:'yes'})).text.includes('Assignments changed'));
 if(process.argv.includes('--visual')){console.log(`VISUAL ${origin}${path} ADMIN ${origin}/admin/product-faqs PASSWORD faq-test-password`);await new Promise(resolve=>process.stdin.once('data',resolve));}
 await post('/api/admin/faq-assignments',{product:product.publicId});assert.ok(!(await request(origin,path)).text.includes('id="product-faq-heading"'));assert.ok((await admin(target)).text.includes('Reusable FAQ'));
 assert.equal((await post(target,{_action:'delete',count:'0',confirm:'yes'})).status,303);
 console.log('FAQ HTTP integration passed: auth, remote search, quick create API, editor, SSR, Markdown, i18n, visibility, confirmed deletion.');
}catch(e){dumpLogs();throw e;}finally{await stopWorker();await rm(stateDir,{recursive:true,force:true});}
