import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { listOrders, listOrderItems } from '../../../../features/orders/db';
import { buildPaypalExportXlsx, paypalExportRow } from '../../../../features/orders/paypalExport';
import { getFileStorage } from '../../../../features/storage';
import { signToken, verifyToken } from '../../../../features/auth/token';

export const prerender = false;

const PREFIX = 'paypal-exports/';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * POST /api/admin/orders/paypal-export — build the PayPal original-order
 * Excel, store it in the PRIVATE bucket, return a 15-min signed download URL.
 * GET  ?token=… — serve it after the token verifies. Admin-gated by middleware.
 */
export const POST: APIRoute = async () => {
  const orders = await listOrders(env.DB, 100_000, 'created_at DESC', 0);
  const rows = [];
  for (const o of orders) rows.push(paypalExportRow(o, await listOrderItems(env.DB, o.id)));
  const xlsx = buildPaypalExportXlsx(rows);
  const id = `ppx_${crypto.randomUUID().replace(/-/g, '')}`;
  const key = `${PREFIX}${id}.xlsx`;
  await getFileStorage().put(
    key,
    xlsx.buffer.slice(xlsx.byteOffset, xlsx.byteOffset + xlsx.byteLength) as ArrayBuffer,
    XLSX_TYPE,
    { cacheControl: 'private, no-store' },
  );
  const token = await signToken(id, env.AUTH_SECRET ?? '', 900, Math.floor(Date.now() / 1000));
  return new Response(JSON.stringify({
    downloadUrl: `/api/admin/orders/paypal-export?token=${encodeURIComponent(token)}`,
    expiresInSeconds: 900, rows: rows.length,
  }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
};

export const GET: APIRoute = async ({ url }) => {
  const token = url.searchParams.get('token');
  if (!token) return new Response('Not found', { status: 404 });
  const id = await verifyToken(token, env.AUTH_SECRET ?? '', Math.floor(Date.now() / 1000));
  if (!id || !/^ppx_[a-f0-9]+$/.test(id)) return new Response('Not found', { status: 404 });
  const obj = await getFileStorage().get(`${PREFIX}${id}.xlsx`);
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(obj.body, {
    headers: {
      'content-type': XLSX_TYPE,
      'content-disposition': 'attachment; filename="paypal-orders.xlsx"',
      'cache-control': 'no-store',
    },
  });
};
