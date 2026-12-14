import { describe, expect, it } from 'vitest';
import {
  isStoredItemNote,
  MAX_ITEM_NOTE_LENGTH,
  parseItemNote,
  settleItemNote,
} from './itemNote';

describe('parseItemNote (the note for one line)', () => {
  it('treats an absent or blank note as no note', () => {
    expect(parseItemNote(undefined)).toBe('');
    expect(parseItemNote(null)).toBe('');
    expect(parseItemNote('')).toBe('');
    expect(parseItemNote('   \n\t ')).toBe('');
  });

  it('keeps the text, its line breaks, and its inner spacing; only the edges are trimmed', () => {
    expect(parseItemNote('  Gift wrap, please  ')).toBe('Gift wrap, please');
    expect(parseItemNote('line one\nline two')).toBe('line one\nline two');
    expect(parseItemNote('two  spaces, one\ttab')).toBe('two  spaces, one\ttab');
  });

  it('normalizes the newlines a form post delivers (CRLF / CR) to LF', () => {
    // One newline must be one character wherever the note is counted or shown.
    expect(parseItemNote('a\r\nb\rc\nd')).toBe('a\nb\nc\nd');
  });

  it('refuses anything that is not text', () => {
    expect(parseItemNote(42)).toBeNull();
    expect(parseItemNote({ note: 'hi' })).toBeNull();
    expect(parseItemNote(['a'])).toBeNull();
    expect(parseItemNote(true)).toBeNull();
  });

  it('refuses a note past the limit instead of cutting it', () => {
    expect(parseItemNote('x'.repeat(MAX_ITEM_NOTE_LENGTH))).toHaveLength(MAX_ITEM_NOTE_LENGTH);
    expect(parseItemNote('x'.repeat(MAX_ITEM_NOTE_LENGTH + 1))).toBeNull();
    // Measured after trimming: padding is not content.
    expect(parseItemNote(' ' + 'x'.repeat(MAX_ITEM_NOTE_LENGTH) + ' ')).toHaveLength(
      MAX_ITEM_NOTE_LENGTH,
    );
  });

  it('drops invisible control characters but keeps tabs', () => {
    expect(parseItemNote('a\u0000b\u0007c\u001fd\u007fe')).toBe('abcde');
    expect(parseItemNote('a\tb')).toBe('a\tb');
  });

  it('repairs the half of an emoji pair that a maxlength cut can leave behind', () => {
    const whole = '😀';
    const half = whole.slice(0, 1); // lone high surrogate
    expect(parseItemNote(`ok${half}`)).toBe(`ok\uFFFD`);
    // Must still be encodable — a lone surrogate would throw in the cookie.
    expect(() => encodeURIComponent(JSON.stringify({ note: parseItemNote(half) }))).not.toThrow();
  });

  it('is idempotent: a stored note parses to itself', () => {
    const stored = parseItemNote('  16.5 cm\r\nplease\n');
    expect(stored).not.toBeNull();
    expect(parseItemNote(stored)).toBe(stored);
    expect(isStoredItemNote(stored)).toBe(true);
    expect(isStoredItemNote('')).toBe(false);
    expect(isStoredItemNote(' untrimmed ')).toBe(false);
    expect(isStoredItemNote(7)).toBe(false);
  });
});

describe('settleItemNote (reading a note back out of a payment snapshot)', () => {
  it('returns a good note unchanged and nothing for a missing one', () => {
    expect(settleItemNote('Gift wrap')).toBe('Gift wrap');
    expect(settleItemNote(undefined)).toBeNull();
    expect(settleItemNote(null)).toBeNull();
    expect(settleItemNote('   ')).toBeNull();
  });

  it('never throws: bad input is bounded, because a paid order must still record', () => {
    expect(settleItemNote(123)).toBeNull();
    expect(settleItemNote({})).toBeNull();
    expect(settleItemNote('x'.repeat(MAX_ITEM_NOTE_LENGTH + 500))).toHaveLength(
      MAX_ITEM_NOTE_LENGTH,
    );
    expect(settleItemNote('\u0000\u0001')).toBeNull();
  });

  it('does not end on half a surrogate pair after bounding the length', () => {
    // 299 'a' then an emoji: the cut lands inside the pair.
    const bounded = settleItemNote('a'.repeat(MAX_ITEM_NOTE_LENGTH - 1) + '😀');
    expect(bounded).toBe('a'.repeat(MAX_ITEM_NOTE_LENGTH - 1));
  });
});
