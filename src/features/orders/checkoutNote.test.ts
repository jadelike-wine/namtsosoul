import { describe, expect, it } from 'vitest';
import { parseOrderNote } from './checkoutNote';

describe('order notes', () => {
  it('requires a nonblank note for custom sizes and trims its edges', () => {
    expect(parseOrderNote('  ', true)).toBeNull();
    expect(parseOrderNote('  17.5 cm  ', true)).toBe('17.5 cm');
    expect(parseOrderNote(undefined, false)).toBe('');
  });

  it('rejects values that are not text or exceed the length limit', () => {
    expect(parseOrderNote({ size: 17 }, false)).toBeNull();
    expect(parseOrderNote('x'.repeat(501), false)).toBeNull();
    expect(parseOrderNote('x'.repeat(500), false)).toHaveLength(500);
  });
});
