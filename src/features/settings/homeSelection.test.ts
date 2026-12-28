import { describe, expect, it } from 'vitest';
import {
  HOME_SELECTION_MAX,
  parseHomeSelectionIds,
  serializeHomeSelectionIds,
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
