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
import { purgeCacheTags } from '../../../../features/cache/purge';

export const prerender = false;

// POST /api/admin/categories/:id — update, or delete when `_action=delete`.
// :id is the cat_ public ID; numeric row ids are not accepted.
export const POST: APIRoute = async ({ request, params, redirect }) => {
  const publicId = parsePublicId(params.id, 'category');
  const category = publicId ? await getCategoryByPublicId(env.DB, publicId) : null;
  if (!category) return new Response('Not found', { status: 404 });
  const id = category.id;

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
    await purgeCacheTags([CACHE_TAG.catalog]);
    return redirect('/admin/categories', 303);
  }

  const fail = (msg: string) =>
    redirect(`/admin/categories/${publicId}/edit?error=${encodeURIComponent(msg)}`, 303);

  const parsed = parseCategoryForm(form);
  if ('error' in parsed) return fail(parsed.error);

  // The parent selector submits a cat_ public ID; resolve it once, here.
  let parentId: number | null = null;
  if (parsed.data.parentPublicId) {
    const parent = await getCategoryByPublicId(env.DB, parsed.data.parentPublicId);
    if (!parent) return fail('That parent category no longer exists.');
    parentId = parent.id;
  }

  // Cycle guard: a category can't be its own ancestor.
  if (parentId != null) {
    const blocked = new Set(await descendantIds(env.DB, id));
    if (blocked.has(parentId)) {
      return fail('A category cannot be moved under itself or one of its sub-categories.');
    }
  }

  const slug = await uniqueCategorySlug(env.DB, parsed.data.slugInput || parsed.data.name, id);
  await updateCategory(env.DB, id, {
    name: parsed.data.name,
    slug,
    parent_id: parentId,
  });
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
  await purgeCacheTags([CACHE_TAG.catalog]);
  return redirect('/admin/categories', 303);
};
