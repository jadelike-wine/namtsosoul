import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  updateCategory,
  deleteCategory,
  descendantIds,
  getCategoryByPublicId,
  getCategory,
} from '../../../../features/categories/db';
import { parseCategoryForm } from '../../../../features/categories/form';
import { uniqueCategorySlug } from '../../../../features/categories/slug';
import { parsePublicId } from '../../../../features/ids/publicId';
import { recordUrlAlias } from '../../../../features/shopify/db';
import { CACHE_TAG } from '../../../../features/cache/tags';
import { invalidateCacheTags } from '../../../../features/cache/purge';
import { withAdminWarnings } from '../../../../features/admin/notices';
import { localeFromCookie, localized } from '../../../../features/i18n/locale';
import { parseSizeTemplate } from '../../../../features/products/braceletSize';

export const prerender = false;

// POST /api/admin/categories/:id — update, or delete when `_action=delete`.
// :id is the cat_ public ID; numeric row ids are not accepted.
export const POST: APIRoute = async ({ request, params, redirect, cookies }) => {
  const publicId = parsePublicId(params.id, 'category');
  const category = publicId ? await getCategoryByPublicId(env.DB, publicId) : null;
  if (!category) return new Response(localized(localeFromCookie(cookies.get('locale')?.value), 'Not found', '未找到'), { status: 404 });
  const id = category.id;
  // The messages below reach the merchant through a redirect, so they are
  // composed here rather than in a template — pick the language now.
  const tr = (en: string, zh: string) => localized(localeFromCookie(cookies.get('locale')?.value), en, zh);

  const form = await request.formData();

  if (String(form.get('_action')) === 'delete') {
    // The old URL is about to 404 — record where it should go (the parent
    // category, or the catalog root) so the Shopify redirect export can 301 it.
    let targetUrl = '/';
    if (category.parent_id) {
      const parent = await getCategory(env.DB, category.parent_id);
      if (parent) targetUrl = `/categories/${parent.slug}`;
    }
    await deleteCategory(env.DB, id);
    // Awaited, not fire-and-forget: Workers can tear the request down as soon
    // as the response is sent, which would silently lose the alias.
    try {
      await recordUrlAlias(env.DB, {
        resource_kind: 'category',
        resource_id: id,
        old_url: `/categories/${category.slug}`,
        new_url: targetUrl,
      });
    } catch (err) {
      console.error('Record category URL alias failed:', err);
    }
    // The delete is COMMITTED; reporting a cache miss as a failure would make a
    // finished delete look failed. Redirect with the warning instead.
    const cache = await invalidateCacheTags([CACHE_TAG.catalog]);
    return redirect(
      withAdminWarnings(
        '/admin/categories',
        cache.status === 'failed' ? ['cache-not-refreshed'] : [],
      ),
      303,
    );
  }

  const fail = (msg: string) =>
    redirect(`/admin/categories/${publicId}/edit?error=${encodeURIComponent(msg)}`, 303);

  const parsed = parseCategoryForm(form);
  if ('error' in parsed) return fail(parsed.error);
  const sizeTemplate = form.has('size_template') ? String(form.get('size_template') ?? '').trim() : (category.size_template ?? '');
  if (sizeTemplate && !parseSizeTemplate(sizeTemplate)) return fail(tr('Invalid size template. Use inch ranges or custom:label, one per line.', '尺寸模板无效，请每行填写英寸范围或 custom:名称。'));

  // The parent selector submits a cat_ public ID; resolve it once, here.
  let parentId: number | null = null;
  if (parsed.data.parentPublicId) {
    const parent = await getCategoryByPublicId(env.DB, parsed.data.parentPublicId);
    if (!parent) return fail(tr('That parent category no longer exists.', '该父分类已不存在。'));
    parentId = parent.id;
  }

  // Cycle guard: a category can't be its own ancestor.
  if (parentId != null) {
    const blocked = new Set(await descendantIds(env.DB, id));
    if (blocked.has(parentId)) {
      return fail(
        tr(
          'A category cannot be moved under itself or one of its sub-categories.',
          '分类不能移动到自身或其子分类之下。',
        ),
      );
    }
  }

  const slug = await uniqueCategorySlug(env.DB, parsed.data.slugInput || parsed.data.name, id);
  // A stale caller that predates a field keeps its stored value when the field
  // is absent; the current admin form always submits both. An empty string is a
  // deliberate clear, and the no-JS remove-image checkbox clears the association.
  const description = form.has('description')
    ? parsed.data.description
    : (category.description ?? null);
  const imageKey =
    form.has('image_key') || form.has('remove_image')
      ? parsed.data.imageKey
      : (category.image_key ?? null);
  const updated = await updateCategory(env.DB, id, {
    name: parsed.data.name,
    slug,
    parent_id: parentId,
    size_template: sizeTemplate || null,
    image_key: imageKey,
    description,
  });
  if (!updated) {
    return fail(tr('That image is no longer in the media library.', '该图片已不在媒体库中。'));
  }
  // If the slug moved, record the old URL for the redirect export (301 history).
  if (category.slug && slug !== category.slug) {
    try {
      await recordUrlAlias(env.DB, {
        resource_kind: 'category',
        resource_id: id,
        old_url: `/categories/${category.slug}`,
        new_url: `/categories/${slug}`,
      });
    } catch (err) {
      console.error('Record category URL alias failed:', err);
    }
  }
  // Same rule as the delete above: the update is committed, so a purge failure
  // is a warning on the list page, never a 500 that hides the saved change.
  const cache = await invalidateCacheTags([CACHE_TAG.catalog]);
  return redirect(
    withAdminWarnings(
      '/admin/categories',
      cache.status === 'failed' ? ['cache-not-refreshed'] : [],
    ),
    303,
  );
};
