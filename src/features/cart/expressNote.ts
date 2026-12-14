import type { AstroCookies } from 'astro';
import { parseItemNote } from '../orders/itemNote.ts';

/**
 * "Buy now" starts as a POST — a note must travel in a request body, never in a
 * URL, where it would reach access logs, browser history, and Referer headers —
 * and then lands on a GET page, so /express stays a safe history entry (reload
 * and Back never ask to resubmit). A GET can only carry what belongs in a URL,
 * so the note makes that one hop in this short-lived cookie instead.
 *
 * The cookie is bound to a random nonce that travels in the URL: only the GET
 * that the POST redirected to will read it, so a stale cookie left by an
 * abandoned Buy now can never attach its note to a later visit. It is re-validated
 * on the way out and, as everywhere, treated as plain text that changes no price.
 */
const COOKIE = 'express_note';
const MAX_AGE_SECONDS = 15 * 60;

/** Keep the note for the next GET and return the nonce that GET must present. */
export function stashExpressNote(cookies: AstroCookies, note: string, secure: boolean): string {
  const nonce = crypto.randomUUID().replace(/-/g, '');
  cookies.set(COOKIE, { n: nonce, note }, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure,
    maxAge: MAX_AGE_SECONDS,
  });
  return nonce;
}

/**
 * The note stashed for exactly this request (matched by `nonce`), '' when there
 * is none. Not consumed on read: the page must survive a reload.
 */
export function readExpressNote(cookies: AstroCookies, nonce: string | null | undefined): string {
  if (!nonce) return '';
  const raw = cookies.get(COOKIE);
  if (!raw) return '';
  try {
    const parsed = raw.json() as { n?: unknown; note?: unknown };
    if (!parsed || parsed.n !== nonce) return '';
    return parseItemNote(parsed.note) ?? '';
  } catch {
    return '';
  }
}
