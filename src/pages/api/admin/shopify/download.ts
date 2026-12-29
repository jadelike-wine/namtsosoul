import { localeFromCookie, localized } from '../../../../features/i18n/locale';
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getFileStorage } from '../../../../features/storage';
import { fetchExportZip } from '../../../../features/shopify/export';

export const prerender = false;

/**
 * GET /api/admin/shopify/download?token=… — serve a previously exported
 * migration ZIP.
 *
 * The token is HMAC-signed (AUTH_SECRET) and time-limited (15 min default,
 * see export.ts). No token, bad token, expired token, or an unknown/failed
 * job all return 404 — a leaked link dies quietly instead of leaking data.
 *
 * Admin-gated like every other /api/admin/* route (src/middleware.ts), and
 * the ZIP content is additionally protected by the token: even a logged-in
 * admin cannot fetch an export that is not theirs to download right now.
 */
export const GET: APIRoute = async ({ url , cookies}) => {
  const token = url.searchParams.get('token');
  if (!token) return new Response(localized(localeFromCookie(cookies.get('locale')?.value), 'Missing download token', '缺少下载令牌'), { status: 404 });

  let result: Awaited<ReturnType<typeof fetchExportZip>>;
  try {
    result = await fetchExportZip(env.DB, getFileStorage(), env.AUTH_SECRET ?? '', token);
  } catch (err) {
    console.error('Export download failed:', err);
    return new Response(localized(localeFromCookie(cookies.get('locale')?.value), 'Download unavailable', '下载不可用'), { status: 500 });
  }
  if (!result) return new Response(localized(localeFromCookie(cookies.get('locale')?.value), 'Download not found or expired', '下载不存在或已过期'), { status: 404 });

  // Response() takes a BufferSource; a Uint8Array view is not one in the
  // Workers type surface, so hand it the exact byte range as an ArrayBuffer.
  const body = result.zip.buffer.slice(
    result.zip.byteOffset,
    result.zip.byteOffset + result.zip.byteLength,
  ) as ArrayBuffer;

  const filename = `shopify-migration-${result.jobPublicId}.zip`;
  return new Response(body, {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    },
  });
};
