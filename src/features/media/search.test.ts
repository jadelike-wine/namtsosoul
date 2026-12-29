import { describe, it, expect } from 'vitest';
import { parseMediaSearch, parseMediaUnused, mediaSearchPattern } from './search';

const parse = (qs: string) => parseMediaSearch(new URLSearchParams(qs));

describe('parseMediaSearch', () => {
  it('reads and trims q', () => {
    expect(parse('q=%20hero%20')).toBe('hero');
  });

  it('is null when absent or blank', () => {
    expect(parse('')).toBeNull();
    expect(parse('q=%20%20')).toBeNull();
  });

  it('caps the term at 100 chars', () => {
    expect(parse(`q=${'a'.repeat(150)}`)).toHaveLength(100);
  });
});

describe('mediaSearchPattern', () => {
  it('wraps the term for substring matching', () => {
    expect(mediaSearchPattern('hero')).toBe('%hero%');
  });

  it('escapes LIKE wildcards so they match literally', () => {
    expect(mediaSearchPattern('50%_off\\x')).toBe('%50\\%\\_off\\\\x%');
  });
});

describe('parseMediaUnused', () => {
  it('is true only for unused=1', () => {
    expect(parseMediaUnused(new URLSearchParams('unused=1'))).toBe(true);
    expect(parseMediaUnused(new URLSearchParams('unused=0'))).toBe(false);
    expect(parseMediaUnused(new URLSearchParams(''))).toBe(false);
  });
});
