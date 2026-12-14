import { describe, expect, it } from 'vitest';
import { clampQuantity, stepQuantity } from './qtyStep';

describe('clampQuantity', () => {
  it('keeps whole numbers inside the range', () => {
    expect(clampQuantity('1')).toBe(1);
    expect(clampQuantity('7')).toBe(7);
    expect(clampQuantity('99')).toBe(99);
  });

  it('clamps both ends and floors decimals', () => {
    expect(clampQuantity('0')).toBe(1);
    expect(clampQuantity('-3')).toBe(1);
    expect(clampQuantity('1.9')).toBe(1);
    expect(clampQuantity('100')).toBe(99);
    expect(clampQuantity('1e3')).toBe(99);
  });

  it('falls back to the minimum for values that are not numbers', () => {
    expect(clampQuantity('')).toBe(1);
    expect(clampQuantity('abc')).toBe(1);
    expect(clampQuantity(undefined)).toBe(1);
  });
});

describe('stepQuantity', () => {
  it('steps in the middle of the range', () => {
    expect(stepQuantity('5', 1)).toBe(6);
    expect(stepQuantity('5', -1)).toBe(4);
  });

  it('does not leave the range at either end (the bug this locks down)', () => {
    // Pressing − at the minimum must STAY at the minimum, not become 0.
    expect(stepQuantity('1', -1)).toBe(1);
    // Pressing + at the maximum must STAY at the maximum, not become 100.
    expect(stepQuantity('99', 1)).toBe(99);
  });

  it('clamps a hand-typed out-of-range value before stepping', () => {
    expect(stepQuantity('0', 1)).toBe(2);
    expect(stepQuantity('100', -1)).toBe(98);
    expect(stepQuantity('abc', -1)).toBe(1);
    expect(stepQuantity('2.7', 1)).toBe(3);
  });

  it('respects a caller-supplied range', () => {
    expect(stepQuantity('10', 1, 1, 10)).toBe(10);
    expect(stepQuantity('1', -1, 1, 10)).toBe(1);
    expect(stepQuantity('9', 1, 1, 10)).toBe(10);
  });
});
