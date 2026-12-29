import type { D1Database } from '@cloudflare/workers-types';
import { productStoryImageKeys } from '../settings/productStory.ts';
import { heroSlideImageKeys } from '../settings/heroSlides.ts';

/** Everywhere one media item is currently used. Empty everywhere = deletable. */
export interface MediaUsage {
  products: Array<{ id: number; public_id: string | null; name: string }>;
  pages: Array<{ id: number; public_id: string | null; title: string }>;
  categories: Array<{ id: number; public_id: string | null; name: string }>;
  blocks?: Array<{id: number; name: string}>;
  faqs?: Array<{id:number;name:string}>;
  logo: boolean;
  /** Used by a store-wide product-page story block. */
  story: boolean;
  /** Used by a homepage hero carousel slide. */
  hero?: boolean;
}

export function emptyUsage(): MediaUsage {
  return { products: [], pages: [], categories: [], logo: false, story: false };
}

export function isUnused(usage: MediaUsage): boolean {
  return (
    usage.products.length === 0 &&
    usage.pages.length === 0 &&
    usage.categories.length === 0 &&
    !(usage.blocks?.length) &&
    !(usage.faqs?.length) &&
    !usage.logo &&
    !usage.story &&
    !usage.hero
  );
}

/**
 * Product usage reads BOTH sources the delete guard checks: the gallery and the
 * denormalized `products.image_key`. Reading only `product_images` would report
 * a primary-only image as unused, so the grid would offer a Delete button that
 * the guarded statement then refuses with 409.
 *
 * UNION (not UNION ALL) plus DISTINCT collapses duplicate gallery rows, which
 * existing databases are explicitly allowed to contain, so one product appears
 * once per media item rather than once per row.
 */
const PRODUCT_USAGE_SQL = `
  SELECT DISTINCT m.id AS media_id, p.id AS product_id, p.public_id AS product_public_id, p.name AS product_name
    FROM media m
    JOIN (
      SELECT product_id, image_key FROM product_images
      UNION
      SELECT id AS product_id, image_key FROM products WHERE image_key IS NOT NULL
    ) refs ON refs.image_key = m.image_key
    JOIN products p ON p.id = refs.product_id
   WHERE m.id IN (%IDS%)
   ORDER BY p.name`;

const PAGE_USAGE_SQL = `
  SELECT pm.media_id AS media_id, pg.id AS page_id, pg.public_id AS page_public_id, pg.title AS page_title
    FROM page_media pm
    JOIN pages pg ON pg.id = pm.page_id
   WHERE pm.media_id IN (%IDS%)
   ORDER BY pg.title`;

const CATEGORY_USAGE_SQL = `
  SELECT DISTINCT m.id AS media_id, c.id AS category_id,
                  c.public_id AS category_public_id, c.name AS category_name
    FROM media m
    JOIN categories c ON c.image_key = m.image_key
   WHERE m.id IN (%IDS%)
   ORDER BY c.name`;

/**
 * Usage for a whole grid page in a bounded number of statements — never one
 * query per row. Ids are bound once per statement (48 parameters for a full
 * page) by joining through `media` rather than also binding a derived key list.
 */
export async function mediaUsageForIds(
  db: D1Database,
  ids: number[],
): Promise<Map<number, MediaUsage>> {
  const usage = new Map<number, MediaUsage>();
  for (const id of ids) usage.set(id, emptyUsage());
  if (ids.length === 0) return usage;

  const placeholders = ids.map(() => '?').join(', ');
  const [products, pages, categories, logo, story, hero] = await db.batch<Record<string, unknown>>([
    db.prepare(PRODUCT_USAGE_SQL.replace('%IDS%', placeholders)).bind(...ids),
    db.prepare(PAGE_USAGE_SQL.replace('%IDS%', placeholders)).bind(...ids),
    db.prepare(CATEGORY_USAGE_SQL.replace('%IDS%', placeholders)).bind(...ids),
    db.prepare("SELECT value FROM settings WHERE key = 'logo_image_key'"),
    db.prepare("SELECT value FROM settings WHERE key = 'product_story'"),
    db.prepare("SELECT value FROM settings WHERE key = 'home_hero_slides'"),
  ]);

  for (const row of (products.results ?? []) as Array<{
    media_id: number;
    product_id: number;
    product_public_id: string | null;
    product_name: string;
  }>) {
    usage
      .get(row.media_id)
      ?.products.push({ id: row.product_id, public_id: row.product_public_id, name: row.product_name });
  }
  for (const row of (pages.results ?? []) as Array<{
    media_id: number;
    page_id: number;
    page_public_id: string | null;
    page_title: string;
  }>) {
    usage
      .get(row.media_id)
      ?.pages.push({ id: row.page_id, public_id: row.page_public_id, title: row.page_title });
  }
  for (const row of (categories.results ?? []) as Array<{
    media_id: number;
    category_id: number;
    category_public_id: string | null;
    category_name: string;
  }>) {
    usage
      .get(row.media_id)
      ?.categories.push({
        id: row.category_id,
        public_id: row.category_public_id,
        name: row.category_name,
      });
  }

  const logoKey = ((logo.results ?? []) as Array<{ value: string }>)[0]?.value;
  if (logoKey) {
    // One extra lookup for the single logo key, not one per row.
    const row = await db
      .prepare('SELECT id FROM media WHERE image_key = ?')
      .bind(logoKey)
      .first<{ id: number }>();
    const entry = row ? usage.get(row.id) : undefined;
    if (entry) entry.logo = true;
  }

  // Story image keys live inside one JSON document rather than in a join table,
  // so resolve them here instead of adding per-row queries.
  const storyKeys = productStoryImageKeys(
    ((story.results ?? []) as Array<{ value: string }>)[0]?.value,
  );
  if (storyKeys.length > 0) {
    const rows = await db
      .prepare(`SELECT id FROM media WHERE image_key IN (${storyKeys.map(() => '?').join(', ')})`)
      .bind(...storyKeys)
      .all<{ id: number }>();
    for (const row of rows.results ?? []) {
      const entry = usage.get(row.id);
      if (entry) entry.story = true;
    }
  }

  const heroKeys = heroSlideImageKeys(
    ((hero.results ?? []) as Array<{ value: string }>)[0]?.value,
  );
  if (heroKeys.length > 0) {
    const rows = await db
      .prepare(`SELECT id FROM media WHERE image_key IN (${heroKeys.map(() => '?').join(', ')})`)
      .bind(...heroKeys)
      .all<{ id: number }>();
    for (const row of rows.results ?? []) {
      const entry = usage.get(row.id);
      if (entry) entry.hero = true;
    }
  }

  const refs = await db.prepare(`SELECT DISTINCT m.id AS media_id,b.id,b.name FROM media m JOIN product_story_blocks b
    ON b.image_key=m.image_key OR EXISTS (SELECT 1 FROM product_story_block_media r WHERE r.block_id=b.id AND r.image_key=m.image_key)
    WHERE m.id IN (${placeholders})`).bind(...ids).all<{media_id:number;id:number;name:string}>();
  for (const row of refs.results ?? []) { const entry=usage.get(row.media_id); if(entry) (entry.blocks ??= []).push({id:row.id,name:row.name}); }
  const faqRefs=await db.prepare(`SELECT m.id AS media_id,f.id,f.name FROM media m JOIN product_faq_media r ON r.image_key=m.image_key JOIN product_faqs f ON f.id=r.faq_id WHERE m.id IN (${placeholders})`).bind(...ids).all<{media_id:number;id:number;name:string}>();
  for(const row of faqRefs.results){const entry=usage.get(row.media_id);if(entry)(entry.faqs??=[]).push({id:row.id,name:row.name});}
  return usage;
}

/** Detailed usage for one media item — deletion errors and single inspection. */
export async function mediaUsage(db: D1Database, id: number): Promise<MediaUsage> {
  const map = await mediaUsageForIds(db, [id]);
  return map.get(id) ?? emptyUsage();
}

export interface UsageLink {
  href: string;
  label: string;
  kind: 'product' | 'page' | 'category' | 'logo' | 'story';
  /** Tooltip. Per-kind rather than templated: "the logo that uses this image"
   *  reads wrong, because the logo IS the use rather than a thing having one. */
  title: string;
}

/**
 * Where a media item is used, as admin links. Deleting is refused while any of
 * these exist, so the answer to "why can't I remove this?" should be one click
 * away rather than a name the admin has to go hunting for.
 */
export function usageLinks(usage: MediaUsage, locale: 'en' | 'zh-CN' = 'en'): UsageLink[] {
  return [
    ...(usage.faqs??[]).map(f=>({href:`/admin/product-faqs?id=${f.id}`,label:f.name,kind:'story' as const,title:f.name})),
    ...(usage.blocks ?? []).map(b => ({href:`/admin/story-blocks?id=${b.id}`,label:b.name,kind:"story" as const,title:b.name})),
    ...usage.products.map((p) => ({
      href: `/admin/products/${p.public_id}/edit`,
      label: p.name,
      kind: 'product' as const,
      title: locale === 'zh-CN' ? `编辑 ${p.name}` : `Edit ${p.name}`,
    })),
    ...usage.pages.map((p) => ({
      href: `/admin/pages/${p.public_id}/edit`,
      label: p.title,
      kind: 'page' as const,
      title: locale === 'zh-CN' ? `编辑页面 ${p.title}` : `Edit the ${p.title} page`,
    })),
    ...usage.categories.map((c) => ({
      href: `/admin/categories/${c.public_id}/edit`,
      label: c.name,
      kind: 'category' as const,
      title: locale === 'zh-CN' ? `编辑分类 ${c.name}` : `Edit the ${c.name} category`,
    })),
    // The logo is a setting, not a row, so it links to where it is chosen.
    ...(usage.logo
      ? [
          {
            href: '/admin/settings',
            label: locale === 'zh-CN' ? '商店标志' : 'Store logo',
            kind: 'logo' as const,
            title: locale === 'zh-CN' ? '在设置中更换标志' : 'Change the logo in Settings',
          },
        ]
      : []),
    ...(usage.hero
      ? [
          {
            href: '/admin/hero-carousel',
            label: locale === 'zh-CN' ? '首页 Hero 走马灯' : 'Hero carousel',
            kind: 'story' as const,
            title:
              locale === 'zh-CN'
                ? '在 Hero 走马灯中更换图片'
                : 'Change the image in the hero carousel',
          },
        ]
      : []),
    // The story blocks are one setting document, so this links to its editor.
    ...(usage.story
      ? [
          {
            href: '/admin/product-story',
            label: locale === 'zh-CN' ? '商品故事' : 'Product story',
            kind: 'story' as const,
            title:
              locale === 'zh-CN'
                ? '在商品故事中更换图片'
                : 'Change the image in the product story',
          },
        ]
      : []),
  ];
}

/** Human-readable "why can't I delete this" message. */
export function describeUsage(usage: MediaUsage, locale: 'en' | 'zh-CN' = 'en'): string {
  if (locale === 'zh-CN') {
    const parts: string[] = (usage.blocks ?? []).map(b => b.name);
    if (usage.products.length) parts.push(`${usage.products.length} 个商品（${usage.products.map(p => p.name).join('、')}）`);
    if (usage.pages.length) parts.push(`${usage.pages.length} 个页面（${usage.pages.map(p => p.title).join('、')}）`);
    if (usage.categories.length) parts.push(`${usage.categories.length} 个分类（${usage.categories.map(c => c.name).join('、')}）`);
    if (usage.faqs?.length) parts.push(`${usage.faqs.length} 条商品 FAQ（${usage.faqs.map(f => f.name).join('、')}）`);
    if (usage.logo) parts.push('商店标志');
    if (usage.story) parts.push('商品故事');
    if (usage.hero) parts.push('首页 Hero 走马灯');
    return parts.join('和');
  }
  const parts: string[] = (usage.blocks ?? []).map(b => b.name);
  if (usage.products.length > 0) {
    parts.push(
      `${usage.products.length} product${usage.products.length === 1 ? '' : 's'} (${usage.products
        .map((p) => p.name)
        .join(', ')})`,
    );
  }
  if (usage.pages.length > 0) {
    parts.push(
      `${usage.pages.length} page${usage.pages.length === 1 ? '' : 's'} (${usage.pages
        .map((p) => p.title)
        .join(', ')})`,
    );
  }
  if (usage.categories.length > 0) {
    parts.push(
      `${usage.categories.length} categor${usage.categories.length === 1 ? 'y' : 'ies'} (${usage.categories
        .map((c) => c.name)
        .join(', ')})`,
    );
  }
  if (usage.faqs?.length) {
    parts.push(
      `${usage.faqs.length} product FAQ${usage.faqs.length === 1 ? '' : 's'} (${usage.faqs
        .map((f) => f.name)
        .join(', ')})`,
    );
  }
  if (usage.logo) parts.push('the store logo');
  if (usage.story) parts.push('the product story');
  if (usage.hero) parts.push('the hero carousel');
  return parts.join(' and ');
}
