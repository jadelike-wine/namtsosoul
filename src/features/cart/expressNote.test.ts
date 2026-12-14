import { describe, it, expect } from 'vitest';
import type { AstroCookies } from 'astro';
import { readExpressNote, stashExpressNote } from './expressNote';
import { MAX_ITEM_NOTE_LENGTH } from '../orders/itemNote';

/** In-memory AstroCookies stand-in: serves what was set, like a cookie jar. */
class CookieJar {
  readonly jar = new Map<string, { value: string; options: Record<string, unknown> }>();
  get cookies(): AstroCookies {
    return {
      get: (name: string) => {
        const entry = this.jar.get(name);
        return entry ? { value: entry.value, json: () => JSON.parse(entry.value) } : undefined;
      },
      // Like Astro: an object value is serialized as JSON, a string is set as-is.
      set: (name: string, value: unknown, options: Record<string, unknown>) => {
        this.jar.set(name, {
          value: typeof value === 'string' ? value : JSON.stringify(value),
          options,
        });
      },
    } as unknown as AstroCookies;
  }
}

describe('the Buy-now note stash (POST → GET hop)', () => {
  it('hands the note to exactly the GET that carries the nonce', () => {
    const jar = new CookieJar();
    const nonce = stashExpressNote(jar.cookies, 'Gift wrap, please', true);
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(readExpressNote(jar.cookies, nonce)).toBe('Gift wrap, please');
  });

  it('is not consumed on read, so the page survives a reload', () => {
    const jar = new CookieJar();
    const nonce = stashExpressNote(jar.cookies, 'Gift wrap', false);
    expect(readExpressNote(jar.cookies, nonce)).toBe('Gift wrap');
    expect(readExpressNote(jar.cookies, nonce)).toBe('Gift wrap');
  });

  it('gives nothing to a request without the nonce', () => {
    // A cookie left by an abandoned Buy now must never attach its note to a
    // later visit, an older link, or anyone who guesses the product.
    const jar = new CookieJar();
    stashExpressNote(jar.cookies, 'private request', false);
    expect(readExpressNote(jar.cookies, undefined)).toBe('');
    expect(readExpressNote(jar.cookies, null)).toBe('');
    expect(readExpressNote(jar.cookies, '')).toBe('');
  });

  it('gives nothing to a different nonce', () => {
    const jar = new CookieJar();
    stashExpressNote(jar.cookies, 'private request', false);
    expect(readExpressNote(jar.cookies, '0'.repeat(32))).toBe('');
    expect(readExpressNote(jar.cookies, 'not-a-nonce')).toBe('');
  });

  it('a new stash replaces the old one', () => {
    const jar = new CookieJar();
    const first = stashExpressNote(jar.cookies, 'first', false);
    const second = stashExpressNote(jar.cookies, 'second', false);
    expect(readExpressNote(jar.cookies, first)).toBe('');
    expect(readExpressNote(jar.cookies, second)).toBe('second');
  });

  it('stores an empty note as empty, so skipping the note is a valid choice', () => {
    const jar = new CookieJar();
    const nonce = stashExpressNote(jar.cookies, '', false);
    expect(readExpressNote(jar.cookies, nonce)).toBe('');
  });

  it('never trusts the cookie: a tampered or oversized note reads as absent', () => {
    const jar = new CookieJar();
    const nonce = stashExpressNote(jar.cookies, 'fine', false);
    const parsed = JSON.parse(jar.jar.get('express_note')!.value) as { n: string; note: unknown };
    for (const tampered of [
      { ...parsed, note: 'x'.repeat(MAX_ITEM_NOTE_LENGTH + 1) },
      { ...parsed, note: 42 },
      { ...parsed, note: { html: '<script>' } },
      { n: nonce, note: undefined },
    ]) {
      jar.jar.set('express_note', { value: JSON.stringify(tampered), options: {} });
      expect(readExpressNote(jar.cookies, nonce)).toBe('');
    }
    jar.jar.set('express_note', { value: 'not json', options: {} });
    expect(readExpressNote(jar.cookies, nonce)).toBe('');
    expect(readExpressNote(new CookieJar().cookies, nonce)).toBe('');
  });

  it('sets the cookie httpOnly, same-site, short-lived, and secure when the site is', () => {
    const jar = new CookieJar();
    stashExpressNote(jar.cookies, 'Gift wrap', true);
    expect(jar.jar.get('express_note')?.options).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      maxAge: 15 * 60,
    });
    expect(JSON.parse(jar.jar.get('express_note')!.value).note).toBe('Gift wrap');
  });
});
