import { describe, expect, it } from 'vitest';
import { resolveRequestId } from './requestId';

describe('resolveRequestId', () => {
  const gen = () => 'generated-id-1234';

  it('honours a safe incoming id', () => {
    expect(resolveRequestId('abcDEF0123._-', gen)).toBe('abcDEF0123._-');
    expect(resolveRequestId('  abcDEF0123  ', gen)).toBe('abcDEF0123');
  });

  it('replaces missing, short, oversized or unsafe ids', () => {
    for (const bad of [null, undefined, '', 'short', 'x'.repeat(129), 'has space in it', 'line\nbreak-injection', 'semi;colon-id']) {
      expect(resolveRequestId(bad, gen)).toBe('generated-id-1234');
    }
  });
});
