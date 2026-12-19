/** Keep the path, query and method when moving the www host to the primary host. */
export function redirectStoreHost(request: Request): Response | undefined {
  const url = new URL(request.url);
  if (url.hostname !== 'www.kailashorigin.com') return undefined;
  url.protocol = 'https:';
  url.host = 'kailashorigin.com';
  return Response.redirect(url.toString(), 308);
}
