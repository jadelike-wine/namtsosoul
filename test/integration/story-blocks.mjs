import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {seedCleanStore,adminCookie,startWorker,stopWorker,freePort,postForm,request,requireRow,dumpLogs} from '../helpers/wrangler-admin.mjs';
const stateDir=await mkdtemp(join(tmpdir(),'minshop-stories-'));
try {
 const passwordHash=await seedCleanStore(stateDir,'story-test-password');
 const cookie=await adminCookie({authSecret:'story-test-secret',passwordHash});
 const {origin}=await startWorker({stateDir,port:await freePort(),authSecret:'story-test-secret',label:'stories'});
 const post=(path,fields)=>postForm(origin,path,cookie,fields);
 const admin=path=>request(origin,path,{headers:{cookie}});
 const unauth=await request(origin,'/admin/story-blocks');assert.equal(unauth.status,303);
 const created=await post('/api/admin/products',{name:'Story Test Product',price:'20',stock:'10',active:'on'});assert.equal(created.status,303);
 const product=requireRow((await admin('/admin/products')).text,'Story Test Product','story fixture');
 const createdStory=await post('/admin/story-blocks',{_action:'create'});assert.equal(createdStory.status,303);
 const target=createdStory.location;assert.match(target,/id=\d+/);const id=new URL(target,origin).searchParams.get('id');
 const fields=[['_action','save'],['name','Reusable Story'],['title','Woven Test Title'],['layout','left'],['enabled','on'],['body_markdown','<script>unsafe()</script>\n\n**Craft**'],['card_title','First'],['card_description','Description'],['card_title','Second'],['card_description','Second description']];
 assert.equal((await post(target,fields)).status,303);
 assert.equal((await post('/api/admin/story-assignments',[['product',product.publicId],['story_id',id]])).status,303);
 const productPath=`/products/${product.slug}`;
 assert.ok(!(await request(origin,productPath)).text.includes('Woven Test Title'),'stories must be hidden by default');
 assert.equal((await post('/admin/story-blocks',{_action:'visibility',story_blocks_enabled:'on'})).status,303);
 let html=(await request(origin,productPath)).text;
 assert.ok(html.includes('Woven Test Title'));assert.ok(html.includes('Second description'));assert.ok(!html.includes('<script>unsafe()'));
 assert.ok(html.indexOf('Woven Test Title')>html.indexOf('data-purchase-form')||html.includes('story-library'));
 assert.ok((await admin(`/admin/products/${product.publicId}/edit`)).text.includes('Reusable Story'));
 assert.ok((await admin('/admin/story-blocks?q=Reusable')).text.includes('Reusable Story'));
 assert.ok(!(await admin('/admin/story-blocks?q=does-not-exist')).text.includes('Reusable Story'));
 const duplicate=await post('/api/admin/story-assignments',[['product',product.publicId],['story_id',id],['story_id',id]]);assert.match(duplicate.location,/error=/);
 await post(target,{_action:'toggle'});assert.ok(!(await request(origin,productPath)).text.includes('Woven Test Title'));
 await post(target,{_action:'toggle'});
 const preview=await post(target,fields.map(([k,v])=>[k,k==='_action'?'preview':v]));assert.equal(preview.status,200);assert.ok(preview.text.includes('story-library'));
 const noConfirm=await post(target,{_action:'delete',count:'1'});assert.equal(noConfirm.status,200);assert.ok(noConfirm.text.includes('Confirm deletion'));
 const stale=await post(target,{_action:'delete',count:'0',confirm:'yes'});assert.ok(stale.text.includes('Assignments changed'));
 if(process.argv.includes('--visual')){
   console.log(`VISUAL ${origin}${productPath} ADMIN ${origin}/admin/story-blocks PASSWORD story-test-password`);
   await new Promise(resolve=>process.stdin.once('data',resolve));
 }
 await post('/admin/story-blocks',{_action:'visibility'});
 assert.ok(!(await request(origin,productPath)).text.includes('Woven Test Title'));
 await post('/admin/story-blocks',{_action:'visibility',story_blocks_enabled:'on'});
 assert.ok((await request(origin,productPath)).text.includes('Woven Test Title'),'turning off must preserve assignments');
 await post('/api/admin/story-assignments',{product:product.publicId});assert.ok(!(await request(origin,productPath)).text.includes('Woven Test Title'));
 assert.ok((await admin('/admin/story-blocks')).text.includes('Reusable Story'));
 assert.equal((await post(target,{_action:'delete',count:'0',confirm:'yes'})).status,303);
 assert.ok(!(await admin('/admin/story-blocks')).text.includes('Reusable Story'));
 console.log('Story blocks HTTP integration passed: auth, CRUD, cards, association, search, preview, disabling, unlink and confirmed deletion.');
} catch(e){dumpLogs();throw e;} finally {await stopWorker();await rm(stateDir,{recursive:true,force:true});}
