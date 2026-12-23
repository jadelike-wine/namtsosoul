import {describe,it,expect} from 'vitest';
import {experimental_AstroContainer as AstroContainer} from 'astro/container';
import RemoteAssociations from '../admin/RemoteAssociations.astro';

// The selected row is merchant content plus caller-localized system meta, just
// like Assignments.astro / product-faqs.astro build it.
const selectedFor=(zh:boolean)=>[{
  id:1,
  label:'How is it woven?',
  meta:zh?'材质与工艺 · 启用':'Materials & Craftsmanship · Enabled',
  href:'/admin/product-faqs?id=1',
}];
const render=async(locale:'en'|'zh-CN',extra:Record<string,unknown>={})=>{
  const zh=locale==='zh-CN';
  const container=await AstroContainer.create();
  return container.renderToString(RemoteAssociations as never,{
    props:{
      id:'faq-search',endpoint:'/api/admin/faqs',name:'faq_id',
      placeholder:zh?'搜索已有 FAQ...':'Search existing FAQs...',
      ordered:true,quickCreate:true,selected:selectedFor(zh),...extra,
    },
    request:new Request('http://localhost/admin/product-faqs',{headers:{cookie:`locale=${locale}`}}),
  });
};
const decode=(value:string)=>value
  .replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
const runtimeMessages=(html:string):Record<string,string>=>{
  const attribute=/data-messages="([^"]*)"/.exec(html);
  expect(attribute).not.toBeNull();
  return JSON.parse(decode(attribute![1]!));
};

describe('FAQ association editor localization',()=>{
  it('server-renders the quick-create dialog and row controls in one language, never both',async()=>{
    const en=await render('en');
    const zh=await render('zh-CN');

    expect(en).toContain('>Retry<');
    expect(zh).toContain('>重试<');
    expect(en).not.toContain('重试');
    expect(zh).not.toContain('>Retry<');

    expect(en).toContain('data-empty="No matching FAQs"');
    expect(zh).toContain('data-empty="无匹配 FAQ"');

    // Both languages keep the two content fields distinguishable; the Chinese
    // field name is content, not interface copy, so it stays in English UI.
    expect(en).toContain('>Internal name<');
    expect(en).toContain('>Question<');
    expect(en).toContain('>Question · 中文<');
    expect(en).toContain('>Answer · Markdown<');
    expect(en).toContain('>Answer · 中文 Markdown<');
    expect(en).toContain('>Category<');
    expect(en).toContain('>Create New FAQ<');
    expect(en).toContain('>Create and add<');
    expect(en).toContain('>Cancel<');
    expect(en).toContain('>Unlink<');
    expect(en).toContain('aria-label="Move up: How is it woven?"');
    expect(en).toContain('aria-label="Move down: How is it woven?"');
    expect(en).toContain('aria-label="Unlink: How is it woven?"');
    expect(en).toMatch(/<option value="cultural">Cultural Symbolism<\/option>/);

    expect(zh).toContain('>内部名称<');
    expect(zh).toContain('>问题<');
    expect(zh).toContain('>问题 · 中文<');
    expect(zh).toContain('>答案 · Markdown<');
    expect(zh).toContain('>答案 · 中文 Markdown<');
    expect(zh).toContain('>分类<');
    expect(zh).toContain('>新建 FAQ<');
    expect(zh).toContain('>创建并添加<');
    expect(zh).toContain('>取消<');
    expect(zh).toContain('>解除关联<');
    expect(zh).toContain('aria-label="上移：How is it woven?"');
    expect(zh).toContain('aria-label="下移：How is it woven?"');
    expect(zh).toContain('aria-label="解除关联：How is it woven?"');
    expect(zh).toMatch(/<option value="cultural">文化寓意<\/option>/);
    expect(zh).toMatch(/<option value="materials">材质与工艺<\/option>/);

    for(const html of [en,zh]){
      // No pre-joined "English / 中文" interface strings survive anywhere.
      expect(html).not.toContain(' / ');
      for(const mixed of ['Retry / 重试','Unlink / 解除关联','Create New FAQ / 新建 FAQ','Create and add / 创建并添加','Cancel / 取消','Internal name / 内部名称','Question / 问题','Answer · Markdown / 答案','Category / 分类','No matching FAQs / 无匹配 FAQ','Cultural Symbolism / 文化寓意','Materials & Craftsmanship / 材质与工艺']){
        expect(html).not.toContain(mixed);
      }
    }
  });

  it('carries every client-script message for the current language',async()=>{
    const en=runtimeMessages(await render('en'));
    const zh=runtimeMessages(await render('zh-CN'));

    expect(en).toEqual({
      loading:'Loading...',searchFailed:'Search failed',added:'Added. Save associations to apply',saved:'Save associations to apply',
      unlink:'Unlink',moveUp:'Move up',moveDown:'Move down',separator:': ',
      cacheWarning:'FAQ saved, but storefront cache was not refreshed. Do not create it again.',createFailed:'Unable to create FAQ',
    });
    expect(zh).toEqual({
      loading:'搜索中…',searchFailed:'搜索失败',added:'已添加，请保存关联',saved:'请保存关联',
      unlink:'解除关联',moveUp:'上移',moveDown:'下移',separator:'：',
      cacheWarning:'FAQ 已保存，但前台缓存未刷新，请勿重复创建。',createFailed:'创建失败',
    });
    for(const value of [...Object.values(en),...Object.values(zh)]){
      expect(value).not.toContain(' / ');
    }
  });

  it('lets an explicit locale prop override the cookie for isolated renders',async()=>{
    const fromProp=await render('en',{locale:'zh-CN'});
    expect(fromProp).toContain('>重试<');
    expect(fromProp).toContain('data-empty="无匹配 FAQ"');
    expect(fromProp).toContain('>新建 FAQ<');
    expect(fromProp).not.toContain('>Retry<');

    const backToEn=await render('zh-CN',{locale:'en'});
    expect(backToEn).toContain('>Retry<');
    expect(backToEn).toContain('data-empty="No matching FAQs"');
  });

  it('uses the product wording for the product picker',async()=>{
    const en=await render('en',{name:'product_id',ordered:false,quickCreate:false,placeholder:'Search existing products...'});
    const zh=await render('zh-CN',{name:'product_id',ordered:false,quickCreate:false,placeholder:'搜索已有商品...'});
    expect(en).toContain('data-empty="No matching products"');
    expect(zh).toContain('data-empty="无匹配商品"');
    expect(en).not.toContain('data-quick-dialog');
    expect(en).not.toContain('data-up');
    expect(zh).not.toContain('data-up');
  });
});
