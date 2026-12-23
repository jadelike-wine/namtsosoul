import {expect,it} from 'vitest';
import {experimental_AstroContainer as AstroContainer} from 'astro/container';
import StoryBlocks from './StoryBlocks.astro';
import {parseBlock} from './db';
function form(){const f=new FormData();f.set('name','Internal');f.set('title','Title');f.set('layout','left');return f;}
it('validates fields and variable cards',()=>{
 const f=form();expect(parseBlock(f).cards).toEqual([]);
 f.append('card_title','First');f.append('card_description','One');f.append('card_title','Second');f.append('card_description','Two');
 expect(parseBlock(f).cards.map(c=>c.title)).toEqual(['First','Second']);
 f.set('layout','unknown');expect(()=>parseBlock(f)).toThrow();
 f.set('layout','left');f.set('image_key','media/test.png');expect(()=>parseBlock(f)).toThrow();
});
it('renders safely, handles no image/cards, uses translated fields and no empty section',async()=>{
 const c=await AstroContainer.create();
 const b={...parseBlock(form()),id:1,body_markdown:'<script>alert(1)</script>\n\n[bad](javascript:alert(1))',title_zh:'中文标题'};
 const html=await c.renderToString(StoryBlocks,{props:{blocks:[b],zh:true}});
 expect(html).toContain('中文标题');expect(html).not.toContain('<script>');expect(html).not.toContain('href="javascript:');expect(html).not.toContain('<img');expect(html).not.toContain('<dl');
 const empty=await c.renderToString(StoryBlocks,{props:{blocks:[]}});expect(empty).not.toContain('<section');
});
it('uses recorded image dimensions to identify portrait stories',async()=>{
 const c=await AstroContainer.create();
 const f=form();f.set('image_key','media/portrait.png');f.set('image_alt','Portrait');
 const b={...parseBlock(f),id:1,image_width:1024,image_height:1536};
 const html=await c.renderToString(StoryBlocks,{props:{blocks:[b]}});
 expect(html).toContain('data-portrait="true"');
 expect(html).toContain('width="1024" height="1536"');
 const landscape=await c.renderToString(StoryBlocks,{props:{blocks:[{...b,image_width:1536,image_height:1024}]}});
 expect(landscape).toContain('data-portrait="false"');
});
