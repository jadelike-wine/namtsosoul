import type { APIRoute } from 'astro';
import { localeFromCookie, safeReturnPath } from '../../features/i18n/locale';

export const prerender = false;

export const POST: APIRoute = async ({ request, cookies, url, redirect }) => {
  const form = await request.formData();
  const locale = localeFromCookie(String(form.get('locale') ?? ''));
  cookies.set('locale', locale, { path: '/', sameSite: 'lax', httpOnly: true, secure: url.protocol === 'https:', maxAge: 31536000 });
  return redirect(safeReturnPath(String(form.get('returnTo') ?? '/')), 303);
};
