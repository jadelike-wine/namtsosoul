import { localeFromCookie, localized } from '../../../../features/i18n/locale';
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getConfig } from '../../../../config';
import { getPageByPublicId, deletePage } from '../../../../features/pages/db';
import { recordUrlAlias } from '../../../../features/shopify/db';
import { parsePageForm } from '../../../../features/pages/form';
import { uniquePageSlug } from '../../../../features/pages/slug';
import { savePageBody, saveWarning } from '../../../../features/pages/save';
import { parsePublicId } from '../../../../features/ids/publicId';
import { CACHE_TAG } from '../../../../features/cache/tags';
import { invalidateCacheTags } from '../../../../features/cache/purge';
import { withAdminWarnings } from '../../../../features/admin/notices';

export const prerender = false;

// POST /api/admin/pages/:id — save, or delete when `_action=delete`.
// :id is the page_ public ID; numeric row ids are not accepted.
export const POST: APIRoute = async ({ request, params, redirect , cookies}) => {
  const publicId = parsePublicId(params.id, 'page');
  const existing = publicId ? await getPageByPublicId(env.DB, publicId) : null;
  if (!existing) return new Response(localized(localeFromCookie(cookies.get('locale')?.value), 'Not found', '未找到'), { status: 404 });
  const id = existing.id;

  const form = await request.formData();

  if (String(form.get('_action')) === 'delete') {
    // Drops the page and its media associations. The files stay in the library.
    // Record the old URL → home so the Shopify redirect export can 301 it.
    try {
      await recordUrlAlias(env.DB, {
        resource_kind: 'page',
        resource_id: id,
        old_url: `/pages/${existing.slug}`,
        new_url: '/',
      });
    } catch (err) {
      console.error('Record page URL alias failed:', err);
    }
    await deletePage(env.DB, id);
    // The row is gone: a purge failure is reported on the list, never thrown —
    // a 500 here would claim the delete failed while it already committed.
    const cache = await invalidateCacheTags([CACHE_TAG.shell]);
    return redirect(
      withAdminWarnings(
        '/admin/pages',
        cache.status === 'failed' ? ['cache-not-refreshed'] : [],
      ),
      303,
    );
  }

  const back = (query: string) => redirect(`/admin/pages/${publicId}/edit${query}`, 303);

  const parsed = parsePageForm(form);
  if ('error' in parsed) return back(`?error=${encodeURIComponent(parsed.error)}`);

  // Keep the slug stable on rename: the form pre-fills the current slug.
  const slugBase = parsed.data.slug || existing.slug || parsed.data.title;
  const slug = await uniquePageSlug(env.DB, slugBase, id);

  const result = await savePageBody(
    env.DB,
    existing,
    { ...parsed.data, slug },
    { baseUrl: getConfig().images.baseUrl },
  );

  // The save is committed above, so the purge reports its outcome instead of
  // throwing — the merchant is told the cache was not cleared, not that the save
  // failed.
  const cache = await invalidateCacheTags([CACHE_TAG.shell]);
  // If the slug moved, record the old URL for the redirect export (301 history).
  if (existing.slug && slug !== existing.slug) {
    try {
      await recordUrlAlias(env.DB, {
        resource_kind: 'page',
        resource_id: id,
        old_url: `/pages/${existing.slug}`,
        new_url: `/pages/${slug}`,
      });
    } catch (err) {
      console.error('Record page URL alias failed:', err);
    }
  }
  const warning = saveWarning(result, localeFromCookie(cookies.get('locale')?.value));
  const saved = `/admin/pages/${publicId}/edit${
    warning ? `?warning=${encodeURIComponent(warning)}` : '?saved=1'
  }`;
  return redirect(
    withAdminWarnings(saved, cache.status === 'failed' ? ['cache-not-refreshed'] : []),
    303,
  );
};
