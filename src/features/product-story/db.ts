import type { D1Database } from '@cloudflare/workers-types';
import { extractMediaKeys } from '../pages/markdown.ts';

export interface Card { title: string; title_zh: string; description: string; description_zh: string }
export interface Block {
  seed_key?: string | null;
  id: number; name: string; eyebrow: string; eyebrow_zh: string; title: string; title_zh: string;
  body_markdown: string; body_markdown_zh: string; image_key: string | null;
  image_alt: string; image_alt_zh: string; layout: 'left' | 'right' | 'full'; enabled: number;
  image_width?: number | null; image_height?: number | null;
  cards: Card[];
}
export const textFields = ['name','eyebrow','eyebrow_zh','title','title_zh','body_markdown','body_markdown_zh','image_alt','image_alt_zh'] as const;
export function parseBlock(form: FormData): Omit<Block, 'id'> {
  const fields = Object.fromEntries(textFields.map(k => [k, String(form.get(k) ?? '').trim()]));
  const titles = form.getAll('card_title');
  const cards = titles.map((_, i) => Object.fromEntries(['title','title_zh','description','description_zh'].map(k => [k, String(form.getAll(`card_${k}`)[i] ?? '').trim()])) as unknown as Card);
  if (!fields.name || !fields.title) throw new Error('Name and title are required.');
  for (const [key, value] of Object.entries(fields)) if (value.length > (key.startsWith('body_') ? 30000 : 500)) throw new Error('Text is too long.');
  if (cards.length > 24 || cards.some(c => !c.title || c.title.length > 200 || c.title_zh.length > 200 || c.description.length > 1000 || c.description_zh.length > 1000)) throw new Error('Use up to 24 complete cards.');
  const layout = String(form.get('layout'));
  if (!['left','right','full'].includes(layout)) throw new Error('Invalid layout.');
  const image_key = form.get('remove_image') ? null : String(form.get('image_key') ?? '').trim() || null;
  if (image_key && !fields.image_alt) throw new Error('Image alt is required.');
  return { ...fields, image_key, layout, enabled: form.has('enabled') ? 1 : 0, cards } as Omit<Block,'id'>;
}

export async function blocks(db: D1Database, productId?: number): Promise<Block[]> {
  const filter = productId == null ? '' : 'JOIN product_story_block_assignments a ON a.block_id=b.id WHERE a.product_id=? AND b.enabled=1';
  const query = db.prepare(`SELECT b.*, m.width AS image_width, m.height AS image_height FROM product_story_blocks b LEFT JOIN media m ON m.image_key=b.image_key ${filter} ORDER BY ${productId == null ? 'b.name, b.id' : 'a.position, b.id'}`);
  const cardQuery = db.prepare(`SELECT c.* FROM product_story_block_cards c ${productId == null ? '' : 'JOIN product_story_block_assignments a ON a.block_id=c.block_id WHERE a.product_id=?'} ORDER BY c.position, c.id`);
  const [rows, cards] = await db.batch(productId == null ? [query, cardQuery] : [query.bind(productId), cardQuery.bind(productId)]);
  const grouped = new Map<number, Card[]>();
  for (const c of cards.results as unknown as (Card & {block_id: number})[]) { const list = grouped.get(c.block_id) ?? []; list.push(c); grouped.set(c.block_id,list); }
  return (rows.results as unknown as Block[]).map(b => ({...b, cards: grouped.get(b.id) ?? []}));
}

/** All claims and content commit in one D1 transaction. FKs serialize deletion races. */
export async function saveBlock(db: D1Database, id: number, block: Omit<Block,'id'>, productIds?: number[], baseUrl = '') {
  const keys = [...new Set([...(block.image_key ? [block.image_key] : []), ...extractMediaKeys(block.body_markdown,{baseUrl}), ...extractMediaKeys(block.body_markdown_zh,{baseUrl})])];
  if(keys.length > 12) throw new Error('Use up to 12 media images per story.');
  const fields = [...textFields, 'image_key','layout','enabled'] as const;
  await db.batch([
    db.prepare(`UPDATE product_story_blocks SET ${fields.map(k => `${k}=?`).join(',')}, updated_at=datetime('now') WHERE id=?`).bind(...fields.map(k => block[k]), id),
    db.prepare('DELETE FROM product_story_block_cards WHERE block_id=?').bind(id),
    ...block.cards.map((c,i) => db.prepare('INSERT INTO product_story_block_cards (block_id,position,title,title_zh,description,description_zh) VALUES (?,?,?,?,?,?)').bind(id,i,c.title,c.title_zh,c.description,c.description_zh)),
    ...(productIds ? [
      db.prepare('DELETE FROM product_story_block_assignments WHERE block_id=? AND product_id NOT IN (SELECT value FROM json_each(?))').bind(id,JSON.stringify(productIds)),
      db.prepare(`INSERT INTO product_story_block_assignments (product_id,block_id,position)
        SELECT p.id,?1,COALESCE((SELECT MAX(position)+1 FROM product_story_block_assignments WHERE product_id=p.id),0)
        FROM products p WHERE p.id IN (SELECT value FROM json_each(?2))
        AND NOT EXISTS (SELECT 1 FROM product_story_block_assignments WHERE product_id=p.id AND block_id=?1)`).bind(id,JSON.stringify(productIds)),
    ] : []),
    db.prepare('DELETE FROM product_story_block_media WHERE block_id=?').bind(id),
    ...keys.map(k => db.prepare('INSERT INTO product_story_block_media (block_id,image_key) VALUES (?,?)').bind(id,k)),
  ]);
}

export async function assign(db: D1Database, productId: number, ids: number[]) {
  if (ids.length > 24 || ids.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(ids).size !== ids.length) throw new Error('Invalid or duplicate stories.');
  await db.batch([
    db.prepare('DELETE FROM product_story_block_assignments WHERE product_id=?').bind(productId),
    ...ids.map((id,i) => db.prepare('INSERT INTO product_story_block_assignments (product_id,block_id,position) VALUES (?,?,?)').bind(productId,id,i)),
  ]);
}
