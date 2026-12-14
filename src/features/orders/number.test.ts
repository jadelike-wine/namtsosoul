import { describe, it, expect } from 'vitest';
import { orderReference } from './number';

describe('orderReference', () => {
  it('is the token portion of the ord_ public ID', () => {
    expect(orderReference('ord_h5tm8qp3vn')).toBe('h5tm8qp3vn');
  });

  it('is blank when the order has no public ID', () => {
    expect(orderReference(null)).toBe('');
  });
});
