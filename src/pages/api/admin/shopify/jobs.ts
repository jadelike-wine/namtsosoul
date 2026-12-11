import { localeFromCookie, localized } from '../../../../features/i18n/locale';
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { listExportJobs, getExportJobByPublicId } from '../../../../features/shopify/db';

export const prerender = false;

/**
 * GET /api/admin/shopify/jobs — the audit trail of migration exports
 * (newest first, up to 20). Each row: actor, parts, status, when, and the
 * ZIP reference. This is the compliance log: who exported what and when.
 *
 * Admin-gated (src/middleware.ts). No PII is in these rows beyond the admin
 * identifier; the sensitive data lives in the private R2 ZIP, fetched only
 * through the signed download route.
 */
export const GET: APIRoute = async ({ url , cookies}) => {
  const onlyId = url.searchParams.get('id');
  if (onlyId) {
    const row = await getExportJobByPublicId(env.DB, onlyId);
    if (!row) return new Response(localized(localeFromCookie(cookies.get('locale')?.value), 'Not found', '未找到'), { status: 404 });
    return new Response(JSON.stringify(row), {
      headers: { 'content-type': 'application/json' },
    });
  }

  // The ZIP's R2 object is deleted by the scheduled sweep once it ages out
  // (see cleanupExpiredExports), while the audit row survives — so a row here
  // can outlive its archive. `zip_key` being NULL is what the UI reads to say
  // "expired, export again" instead of offering a dead link.
  const jobs = await listExportJobs(env.DB, 20);
  return new Response(JSON.stringify({ jobs }), {
    headers: { 'content-type': 'application/json' },
  });
};
