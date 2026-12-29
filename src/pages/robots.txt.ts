import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { publicOrigin } from '../features/http/origin';

export const prerender = false;

export const GET: APIRoute = ({ url }) => {
  // The dev environment (dev.kailashorigin.com) must never be indexed:
  // it is a test store with empty data, and indexing it would compete
  // with the production store in search results.
  if (url.hostname.startsWith('dev.')) {
    return new Response('User-agent: *\nDisallow: /\n', {
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const origin = publicOrigin(url.origin, env.CANONICAL_ORIGIN);
  const body = `User-agent: *
Allow: /
Disallow: /admin
Disallow: /api/
Disallow: /account
Disallow: /order/
Sitemap: ${origin}/sitemap.xml
`;
  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};
