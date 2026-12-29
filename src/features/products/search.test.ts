import { describe, it, expect } from 'vitest';
import { toFtsQuery, editDistance } from './search';

describe('toFtsQuery', () => {
  it('prefix-matches each token', () => {
    expect(toFtsQuery('red mug')).toBe('red* mug*');
  });

  it('strips FTS5 special characters that would cause syntax errors', () => {
    expect(toFtsQuery('"tee-shirt!')).toBe('tee* shirt*');
  });

  it('lowercases', () => {
    expect(toFtsQuery('MUG')).toBe('mug*');
  });

  it('drops stopwords that would AND the query to zero', () => {
    expect(toFtsQuery('the bracelet')).toBe('bracelet*');
    expect(toFtsQuery('a gift for me')).toBe('gift*');
    expect(toFtsQuery('the')).toBe('the*');
  });

  it('returns null for empty or symbol-only input', () => {
    expect(toFtsQuery('   ')).toBeNull();
    expect(toFtsQuery('!!!')).toBeNull();
  });
});

describe('editDistance', () => {
  it('is 0 for identical strings', () => {
    expect(editDistance('mug', 'mug')).toBe(0);
  });

  it('counts single edits (insert/substitute)', () => {
    expect(editDistance('mug', 'moug')).toBe(1);
    expect(editDistance('comfy', 'comfey')).toBe(1);
  });

  it('matches the classic kitten→sitting example', () => {
    expect(editDistance('kitten', 'sitting')).toBe(3);
  });

  it('handles empty strings', () => {
    expect(editDistance('', 'abc')).toBe(3);
    expect(editDistance('abc', '')).toBe(3);
  });
});

import { likeSearchPattern } from './search';

describe('likeSearchPattern', () => {
  it('keeps CJK terms FTS would drop', () => {
    expect(toFtsQuery('手链')).toBeNull();
    expect(likeSearchPattern('手链')).toBe('%手链%');
  });

  it('escapes LIKE wildcards and normalizes whitespace', () => {
    expect(likeSearchPattern('  50%_off \\ ')).toBe('%50\\%\\_off \\\\%');
    expect(likeSearchPattern('tiger   eye')).toBe('%tiger eye%');
  });

  it('returns null for empty input', () => {
    expect(likeSearchPattern('   ')).toBeNull();
  });
});
