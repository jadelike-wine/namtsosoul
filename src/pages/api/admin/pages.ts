import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { createDraft, getPage } from '../../../features/pages/db';
import { uniquePageSlug } from '../../../features/pages/slug';
import { localeFromCookie, localized } from '../../../features/i18n/locale';

export const prerender = false;

// POST /api/admin/pages — create an unpublished draft, then send the author to
// the editor. Two steps on purpose: attaching media needs a page id, so the
// editor only opens once the row exists.
export const POST: APIRoute = async ({ request, redirect, cookies }) => {
  const form = await request.formData();
  // The one message here travels back in the redirect — compose it in the
  // request's language now, while the cookie is still at hand.
  const tr = (en: string, zh: string) => localized(localeFromCookie(cookies.get('locale')?.value), en, zh);
  const title = String(form.get('title') ?? '').trim();
  if (!title) {
    return redirect(
      `/admin/pages/new?error=${encodeURIComponent(tr('Title is required.', '标题为必填项。'))}`,
      303,
    );
  }

  const slugBase = String(form.get('slug') ?? '').trim() || title;
  const slug = await uniquePageSlug(env.DB, slugBase);
  // The editor URL uses the page_ public ID — one read-back after the insert.
  const id = await createDraft(env.DB, title, slug);
  const created = await getPage(env.DB, id);
  return redirect(`/admin/pages/${created?.public_id}/edit`, 303);
};
