import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { createCategory, getCategoryByPublicId } from '../../../features/categories/db';
import { parseCategoryForm } from '../../../features/categories/form';
import { uniqueCategorySlug } from '../../../features/categories/slug';
import { CACHE_TAG } from '../../../features/cache/tags';
import { invalidateCacheTags } from '../../../features/cache/purge';
import { withAdminWarnings } from '../../../features/admin/notices';
import { localeFromCookie, localized } from '../../../features/i18n/locale';
import { parseSizeTemplate } from '../../../features/products/braceletSize';

export const prerender = false;

const fail = (msg: string) => `/admin/categories/new?error=${encodeURIComponent(msg)}`;

// POST /api/admin/categories — create a category, then redirect to the list.
export const POST: APIRoute = async ({ request, redirect, cookies }) => {
  const form = await request.formData();
  // The one message this route composes itself travels back in the redirect.
  const tr = (en: string, zh: string) => localized(localeFromCookie(cookies.get('locale')?.value), en, zh);
  const parsed = parseCategoryForm(form);
  if ('error' in parsed) return redirect(fail(parsed.error), 303);
  const sizeTemplate = String(form.get('size_template') ?? '').trim();
  if (sizeTemplate && !parseSizeTemplate(sizeTemplate)) return redirect(fail(tr('Invalid size template. Use inch ranges or custom:label, one per line.', '尺寸模板无效，请每行填写英寸范围或 custom:名称。')), 303);

  // The parent selector submits a cat_ public ID; resolve it to the row id here
  // at the boundary — relationship writes stay integer internally.
  let parentId: number | null = null;
  if (parsed.data.parentPublicId) {
    const parent = await getCategoryByPublicId(env.DB, parsed.data.parentPublicId);
    if (!parent) {
      return redirect(fail(tr('That parent category no longer exists.', '该父分类已不存在。')), 303);
    }
    parentId = parent.id;
  }

  const slug = await uniqueCategorySlug(env.DB, parsed.data.slugInput || parsed.data.name);
  const created = await createCategory(env.DB, {
    name: parsed.data.name,
    slug,
    parent_id: parentId,
    size_template: sizeTemplate || null,
    image_key: parsed.data.imageKey,
    description: parsed.data.description,
  });
  if (created === null) {
    return redirect(
      fail(tr('That image is no longer in the media library.', '该图片已不在媒体库中。')),
      303,
    );
  }
  // The row is COMMITTED here, so the purge reports instead of throwing: a cache
  // miss must not answer a finished create with a bare 500 and invite a duplicate.
  const cache = await invalidateCacheTags([CACHE_TAG.catalog, CACHE_TAG.shell]);
  return redirect(
    withAdminWarnings(
      '/admin/categories',
      cache.status === 'failed' ? ['cache-not-refreshed'] : [],
    ),
    303,
  );
};
