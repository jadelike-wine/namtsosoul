import type { StorefrontLink, StorefrontNavColumn } from '../features/storefront/models';

type Entry = readonly [slug: string, en: string, zh: string];
const categoryEntries: Entry[] = [
  ['bracelets', 'Bracelets', '手链'], ['necklaces', 'Necklaces', '项链'],
  ['earrings', 'Earrings', '耳饰'], ['rings', 'Rings', '戒指'],
  ['charms', 'Charm', '挂饰'], ['bag', 'Bag', '包袋'],
  ['tibetan-rug', 'Tibetan Rug', '藏毯'], ['offerings', 'Offerings', '供品'],
];
const shopColumns: { en: string; zh: string; entries: Entry[] }[] = [
  { en: 'Himalayan Style', zh: '喜马拉雅风格', entries: [
    ['himalayan-jewelry', 'All Himalayan Jewelry', '喜马拉雅珠宝'],
    ['woven-braided', 'Woven & Braided', '编织系列'],
    ['style-inheritance', 'Style Inheritance', '传承风格'],
    ['108-mala-beads', '108 Mala Beads', '108 颗念珠'], ['dzi-beads', 'Dzi Beads', '天珠'],
    ['protection-charm', 'Protection Charm', '守护挂饰'], ['tibetan-rug', 'Tibetan Rug', '藏毯'],
  ] },
  { en: 'Sacred Materials', zh: '珍贵材质', entries: [
    ['crystal-gem', 'All Crystal & Gem', '水晶与宝石'], ['turquoise', 'Turquoise', '绿松石'],
    ['tibetan-thokcha', 'Tibetan Thokcha', '藏式托甲'], ['clear-quartz', 'Clear Quartz', '白水晶'],
    ['handcrafted-silver', 'Handcrafted Silver', '手工银饰'], ['amethyst', 'Amethyst', '紫水晶'],
    ['citrine', 'Citrine', '黄水晶'], ['gemstones', 'Gemstones', '宝石'],
  ] },
  { en: 'By Totem', zh: '图腾系列', entries: [
    ['om-mani-padme-hum', 'Om Mani Padme Hum', '六字真言'], ['vajra', 'Vajra', '金刚杵'],
    ['zakiram', 'Zakiram', '扎基拉姆'], ['kailash', 'Kailash', '冈仁波齐'],
    ['mandala-palace', 'Mandala Palace', '曼荼罗'], ['zodiac-guardians', 'Zodiac Guardians', '生肖守护'],
  ] },
  { en: 'Collectibles', zh: '珍藏系列', entries: [['antique', 'Antique', '古董']] },
];
const groups: { en: string; zh: string; entries: Entry[] }[] = [
  { en: 'Material Poetry', zh: '材质诗篇', entries: [
    ['nomadic-weaves', 'Nomadic Weaves', '游牧编织'], ['sky-minerals', 'Sky Minerals', '天空矿石'],
    ['sacred-metals', 'Sacred Metals', '神圣金属'], ['earth-bone', 'Earth & Bone', '大地与骨'],
    ['ritual-relics', 'Ritual Relics', '仪式遗珍'],
  ] },
  { en: 'Calling', zh: '心之召唤', entries: [
    ['compassion', 'Compassion', '慈悲'], ['fearless-courage', 'Fearless Courage', '无畏勇气'],
    ['longing-love', 'Longing Love', '爱与思念'], ['inner-stillness', 'Inner Stillness', '内心宁静'],
    ['pure-devotion', 'Pure Devotion', '纯粹虔诚'], ['relief', 'Relief', '释怀'],
    ['spiritual-clarity', 'Spiritual Clarity', '心灵清明'], ['sacred-solitude', 'Sacred Solitude', '静谧独处'],
    ['prayerful-intention', 'Prayerful Intention', '祈愿'],
  ] },
  { en: 'Blessings by Intention', zh: '心愿祝福', entries: [
    ['wealth', 'Wealth', '财富'], ['love', 'Love', '爱情'], ['health', 'Health', '健康'],
    ['protection', 'Protection', '守护'], ['career', 'Career', '事业'],
    ['om-mani-padme-hum', 'Om Mani Padme Hum', '六字真言'],
  ] },
];

/**
 * Exact-path current-page test for `aria-current="page"` on nav/footer links.
 * Only same-site paths can be current; query/hash never participate, and a
 * section prefix (e.g. /products on a product page) is NOT the current page.
 */
export function isCurrentPath(href: string, pathname: string): boolean {
  if (!href.startsWith('/') || href.startsWith('//')) return false;
  const normalize = (value: string): string => {
    const path = value.split(/[?#]/)[0] || '/';
    return path.length > 1 ? path.replace(/\/+$/, '') : path;
  };
  return normalize(href) === normalize(pathname);
}

/** This is a menu vocabulary, not catalog seed data. Every destination must
 * arrive from the server's product-backed category list; missing/empty branches
 * never acquire a speculative URL. Adding products to a category reveals it. */
export function groupedNavigation(links: StorefrontLink[], zh: boolean): StorefrontLink[] {
  const byHref = new Map(links.map((link) => [link.href, link]));
  const resolve = (entries: Entry[]): StorefrontLink[] => entries.flatMap(([slug, en, cn]) => {
    const link = byHref.get(`/categories/${slug}`);
    return link ? [{ text: zh ? cn : en, href: link.href }] : [];
  });
  const column = (en: string, cn: string, children: StorefrontLink[]): StorefrontNavColumn[] =>
    children.length ? [{ title: zh ? cn : en, links: children }] : [];
  const categoryLinks = resolve(categoryEntries);
  const known = new Set([...categoryEntries, ...shopColumns.flatMap((c) => c.entries),
    ...groups.flatMap((g) => g.entries)].map(([slug]) => `/categories/${slug}`));
  // Merchant-created categories outside the reference vocabulary stay discoverable.
  categoryLinks.push(...links.filter((link) => !known.has(link.href) && !link.dropdown));
  const columns = shopColumns.flatMap((c) => column(c.en, c.zh, resolve(c.entries)));
  columns.push(...column('Categories', '商品分类', categoryLinks));
  const allProducts = { text: zh ? '所有商品' : 'All Products', href: '/products' };
  const menu = (en: string, cn: string, cols: StorefrontNavColumn[]): StorefrontLink[] => {
    const first = cols[0]?.links[0];
    return first ? [{ text: zh ? cn : en, href: first.href, dropdown: { columns: cols, feature: null } }] : [];
  };
  return [
    ...menu('Shop', '商店', columns).map((link) => ({ ...link, href: '/products' })),
    ...menu('Categories', '商品分类', categoryLinks.length
      ? column('Categories', '商品分类', [allProducts, ...categoryLinks]) : []),
    ...groups.flatMap((g) => menu(g.en, g.zh, column(g.en, g.zh, resolve(g.entries)))),
  ];
}
