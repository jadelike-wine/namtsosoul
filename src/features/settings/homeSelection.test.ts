import { describe, expect, it } from 'vitest';
import {
  HOME_SELECTION_MAX,
  missingHomeSelectionIds,
  parseHomeSelectionIds,
  serializeHomeSelectionIds,
  validateHomeSelectionPicks,
} from './homeSelection';

describe('home selection picks storage', () => {
  it('parses an ordered id array', () => {
    expect(parseHomeSelectionIds('[3, 1, 2]')).toEqual([3, 1, 2]);
  });

  it('treats absent and malformed values as no picks', () => {
    expect(parseHomeSelectionIds(null)).toEqual([]);
    expect(parseHomeSelectionIds(undefined)).toEqual([]);
    expect(parseHomeSelectionIds('')).toEqual([]);
    expect(parseHomeSelectionIds('not json')).toEqual([]);
    expect(parseHomeSelectionIds('{"ids":[1]}')).toEqual([]);
    expect(parseHomeSelectionIds('42')).toEqual([]);
  });

  it('drops duplicates and non-positive-integer entries, keeping order', () => {
    expect(parseHomeSelectionIds('[2, "3", 2, 0, -1, 1.5, null, 5]')).toEqual([2, 5]);
  });

  it('caps the stored list', () => {
    const many = Array.from({ length: HOME_SELECTION_MAX + 10 }, (_, i) => i + 1);
    expect(parseHomeSelectionIds(JSON.stringify(many))).toHaveLength(HOME_SELECTION_MAX);
  });

  it('serializes cleaned picks, empty as null so the row is deleted', () => {
    expect(serializeHomeSelectionIds([4, 4, 7])).toBe('[4,7]');
    expect(serializeHomeSelectionIds([])).toBeNull();
    expect(serializeHomeSelectionIds([0, -2])).toBeNull();
  });
});

describe('validateHomeSelectionPicks (admin save validation)', () => {
  const known = new Set([1, 2, 3]);

  it('accepts ordered known ids; empty clears the picks', () => {
    expect(validateHomeSelectionPicks(['3', '1'], known)).toEqual({
      pickIds: [3, 1],
      errors: [],
    });
    expect(validateHomeSelectionPicks([], known)).toEqual({ pickIds: [], errors: [] });
  });

  it('errors on malformed, unknown and duplicate ids, keeping valid picks', () => {
    const result = validateHomeSelectionPicks(['1', 'x', '99', '1', ' 2', '0', '1.5'], known);
    expect(result.pickIds).toEqual([1, 2]);
    expect(result.errors).toEqual([
      'Invalid product id: x',
      'Product 99 no longer exists; remove it and save again.',
      'Product 1 is listed more than once.',
      'Invalid product id: 0',
      'Invalid product id: 1.5',
    ]);
  });

  it('caps at HOME_SELECTION_MAX (60), not the display count (6)', () => {
    const ids = Array.from({ length: HOME_SELECTION_MAX }, (_, i) => i + 1);
    const knownMany = new Set([...ids, HOME_SELECTION_MAX + 1]);
    expect(
      validateHomeSelectionPicks(ids.map(String), knownMany).errors,
    ).toEqual([]);
    const over = validateHomeSelectionPicks(
      [...ids, HOME_SELECTION_MAX + 1].map(String),
      knownMany,
    );
    expect(over.pickIds).toHaveLength(HOME_SELECTION_MAX + 1);
    expect(over.errors).toEqual([
      `At most ${HOME_SELECTION_MAX} picks can be saved (the section shows 6; the rest are backfill).`,
    ]);
  });
});

describe('missingHomeSelectionIds', () => {
  it('names stored picks whose product was deleted, in pick order', () => {
    expect(missingHomeSelectionIds([3, 9, 1, 7], new Set([1, 3]))).toEqual([9, 7]);
  });
  it('is empty when every pick still exists', () => {
    expect(missingHomeSelectionIds([1, 2], new Set([1, 2, 3]))).toEqual([]);
    expect(missingHomeSelectionIds([], new Set())).toEqual([]);
  });
});
