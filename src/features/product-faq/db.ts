import type {D1Database} from '@cloudflare/workers-types';
import {categoryKeysMatching,fields,validIds,type Faq} from './model.ts';
import {extractMediaKeys} from '../pages/markdown.ts';

export async function productFaqs(db:D1Database,productId:number,all=false):Promise<Faq[]> {
  return (await db.prepare(`SELECT f.* FROM product_faqs f JOIN product_faq_assignments a ON a.faq_id=f.id WHERE a.product_id=? ${all?'':'AND f.enabled=1'} ORDER BY a.position,f.id`).bind(productId).all<Faq>()).results;
}
export async function searchFaqs(db:D1Database,options:{q?:string;category?:string;enabled?:string;exclude?:number[];page?:number;limit?:number}) {
  const {q='',category='',enabled='',exclude=[],page=1,limit=20}=options;
  const pattern=`%${q.slice(0,200).replace(/[\\%_]/g,'\\$&')}%`;
  const categoryKeys=categoryKeysMatching(q);
  const where=`WHERE (f.name LIKE ?1 ESCAPE '\\' OR f.question LIKE ?1 ESCAPE '\\' OR f.question_zh LIKE ?1 ESCAPE '\\' OR f.answer_markdown LIKE ?1 ESCAPE '\\' OR f.answer_markdown_zh LIKE ?1 ESCAPE '\\' OR f.category IN (SELECT value FROM json_each(?2)))
    AND (?3='' OR f.category=?3) AND (?4='' OR f.enabled=CAST(?4 AS INTEGER)) AND f.id NOT IN (SELECT value FROM json_each(?5))`;
  const args=[pattern,JSON.stringify(categoryKeys),category,enabled,JSON.stringify(exclude)];
  const size=Math.max(1,Math.min(20,limit));
  const [rows,count]=await db.batch([
    db.prepare(`SELECT f.*, (SELECT COUNT(*) FROM product_faq_assignments a WHERE a.faq_id=f.id) AS product_count FROM product_faqs f ${where} ORDER BY f.id DESC LIMIT ?6 OFFSET ?7`).bind(...args,size,(Math.max(1,page)-1)*size),
    db.prepare(`SELECT COUNT(*) AS total FROM product_faqs f ${where}`).bind(...args),
  ]);
  return {items:rows.results as unknown as (Faq&{product_count:number})[],total:Number((count.results[0] as {total:number}).total)};
}
export function assignmentStatements(db:D1Database,productId:number,values:number[]) {
  const ids=validIds(values);
  return [db.prepare('DELETE FROM product_faq_assignments WHERE product_id=?').bind(productId),
    ...ids.map((id,i)=>db.prepare('INSERT INTO product_faq_assignments(product_id,faq_id,position) VALUES (?,?,?)').bind(productId,id,i))];
}
/** How many OTHER FAQs share this question in either language, transitively —
 *  the rows saveFaq's answer sync overwrites besides the one being edited.
 *  Lets the editor warn about the blast radius before saving. */
export async function faqSyncOthers(db:D1Database,id:number|null,question:string,questionZh:string):Promise<number> {
  const row=await db.prepare(`WITH RECURSIVE faq_group(id) AS (
    SELECT id FROM product_faqs WHERE (lower(trim(question))=lower(trim(?1))
      OR (trim(?2)<>'' AND lower(trim(question_zh))=lower(trim(?2))))
      AND (?3 IS NULL OR EXISTS(SELECT 1 FROM product_faqs WHERE id=?3))
    UNION
    SELECT candidate.id FROM faq_group g
      JOIN product_faqs member ON member.id=g.id
      JOIN product_faqs candidate ON lower(trim(candidate.question))=lower(trim(member.question))
        OR (trim(member.question_zh)<>'' AND lower(trim(candidate.question_zh))=lower(trim(member.question_zh)))
  ) SELECT COUNT(*) AS total FROM faq_group WHERE (?3 IS NULL OR id<>?3)`).bind(question,questionZh,id).first<{total:number}>();
  return Number(row?.total??0);
}
export async function saveFaq(db:D1Database,id:number|null,value:Omit<Faq,'id'>,productIds?:number[],baseUrl='') {
  if(productIds) validIds(productIds);
  const keys=[...new Set([...extractMediaKeys(value.answer_markdown,{baseUrl}),...extractMediaKeys(value.answer_markdown_zh,{baseUrl})])];
  if(keys.length>12)throw new Error('Use up to 12 media images per FAQ.');
  // Match either language transitively: two FAQs may share an English question,
  // while one of them also shares a Chinese question with a third FAQ.
  const group = `WITH RECURSIVE faq_group(id) AS (
    SELECT id FROM product_faqs WHERE (lower(trim(question))=lower(trim(?1))
      OR (trim(?2)<>'' AND lower(trim(question_zh))=lower(trim(?2))))
      AND (?3 IS NULL OR EXISTS(SELECT 1 FROM product_faqs WHERE id=?3))
    UNION
    SELECT candidate.id FROM faq_group g
      JOIN product_faqs member ON member.id=g.id
      JOIN product_faqs candidate ON lower(trim(candidate.question))=lower(trim(member.question))
        OR (trim(member.question_zh)<>'' AND lower(trim(candidate.question_zh))=lower(trim(member.question_zh)))
  )`;
  const synchronize = [
    db.prepare(`${group} UPDATE product_faqs SET answer_markdown=?4,answer_markdown_zh=?5,updated_at=datetime('now') WHERE id IN (SELECT id FROM faq_group)`).bind(value.question,value.question_zh,id,value.answer_markdown,value.answer_markdown_zh),
    db.prepare(`${group} DELETE FROM product_faq_media WHERE faq_id IN (SELECT id FROM faq_group)`).bind(value.question,value.question_zh,id),
    ...keys.map(k=>db.prepare(`${group} INSERT INTO product_faq_media(faq_id,image_key) SELECT id,?4 FROM faq_group`).bind(value.question,value.question_zh,id,k)),
  ];
  if(id===null) {
    const result=await db.batch([
      db.prepare(`INSERT INTO product_faqs(${fields.join(',')}) VALUES (${fields.map(()=>'?').join(',')}) RETURNING id`).bind(...fields.map(k=>value[k])),
      // MAX(id) is the just-created AUTOINCREMENT row inside this atomic batch.
      db.prepare('INSERT INTO product_faq_assignments(product_id,faq_id,position) SELECT value,(SELECT MAX(id) FROM product_faqs),COALESCE((SELECT MAX(position)+1 FROM product_faq_assignments WHERE product_id=value),0) FROM json_each(?)').bind(JSON.stringify(productIds??[])),
      ...synchronize,
    ]);
    return Number((result[0].results[0] as {id:number}).id);
  }
  await db.batch([
    db.prepare(`UPDATE product_faqs SET ${fields.map(k=>`${k}=?`).join(',')},updated_at=datetime('now') WHERE id=?`).bind(...fields.map(k=>value[k]),id),
    ...synchronize,
    ...(productIds ? [
      db.prepare('DELETE FROM product_faq_assignments WHERE faq_id=? AND product_id NOT IN (SELECT value FROM json_each(?))').bind(id,JSON.stringify(productIds)),
      // json_each + FK validation deliberately rejects unknown product IDs atomically.
      db.prepare(`INSERT INTO product_faq_assignments(product_id,faq_id,position)
        SELECT value,?1,COALESCE((SELECT MAX(position)+1 FROM product_faq_assignments WHERE product_id=value),0)
        FROM json_each(?2) WHERE NOT EXISTS(SELECT 1 FROM product_faq_assignments WHERE product_id=value AND faq_id=?1)`).bind(id,JSON.stringify(productIds)),
    ]:[]),
  ]);
  return id;
}
