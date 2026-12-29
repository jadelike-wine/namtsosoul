import { describe, expect, it } from 'vitest';
import {
  RECENTLY_VIEWED_MAX,
  parseRecentlyViewed,
  pruneRecentlyViewed,
  recordRecentlyViewed,
} from './recentlyViewed';

describe('parseRecentlyViewed', () => {
  it('reads a stored list newest-first', () => {
    expect(parseRecentlyViewed('["b-piece","a-piece"]')).toEqual(['b-piece', 'a-piece']);
  });

  it('treats missing/corrupt/non-array storage as empty', () => {
    expect(parseRecentlyViewed(null)).toEqual([]);
    expect(parseRecentlyViewed('')).toEqual([]);
    expect(parseRecentlyViewed('{oops')).toEqual([]);
    expect(parseRecentlyViewed('{"slug":"a"}')).toEqual([]);
    expect(parseRecentlyViewed('"a-piece"')).toEqual([]);
  });

  it('drops non-slug entries and duplicates, caps the list', () => {
    const raw = JSON.stringify([
      'ok-piece',
      'ok-piece',
      42,
      'Has Spaces',
      '../etc',
      '',
      ...Array.from({ length: 20 }, (_, i) => `piece-${i}`),
    ]);
    const parsed = parseRecentlyViewed(raw);
    expect(parsed[0]).toBe('ok-piece');
    expect(parsed).toHaveLength(RECENTLY_VIEWED_MAX);
    expect(new Set(parsed).size).toBe(parsed.length);
  });
});

describe('recordRecentlyViewed', () => {
  it('puts the newest view first and dedupes', () => {
    expect(recordRecentlyViewed(['a-piece', 'b-piece'], 'b-piece')).toEqual([
      'b-piece',
      'a-piece',
    ]);
    expect(recordRecentlyViewed(['a-piece'], 'c-piece')).toEqual(['c-piece', 'a-piece']);
  });

  it('caps at the maximum, dropping the oldest', () => {
    const full = Array.from({ length: RECENTLY_VIEWED_MAX }, (_, i) => `piece-${i}`);
    const next = recordRecentlyViewed(full, 'new-piece');
    expect(next).toHaveLength(RECENTLY_VIEWED_MAX);
    expect(next[0]).toBe('new-piece');
    expect(next).not.toContain(`piece-${RECENTLY_VIEWED_MAX - 1}`);
  });

  it('ignores an invalid slug', () => {
    expect(recordRecentlyViewed(['a-piece'], 'Not A Slug')).toEqual(['a-piece']);
  });
});

describe('pruneRecentlyViewed', () => {
  it('removes slugs the catalog no longer returns, keeps order', () => {
    expect(
      pruneRecentlyViewed(['gone-piece', 'kept-piece', 'also-gone'], new Set(['kept-piece'])),
    ).toEqual(['kept-piece']);
  });
});
