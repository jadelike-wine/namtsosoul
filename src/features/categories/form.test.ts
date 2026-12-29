import { describe, expect, it } from 'vitest';
import {
  CATEGORY_DESCRIPTION_MAX,
  CATEGORY_NAME_MAX,
  parseCategoryForm,
} from './form';

const parse = (fields: Record<string, string>) => {
  const form = new FormData();
  form.set('name', 'Himalayan Style');
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return parseCategoryForm(form);
};

describe('parseCategoryForm editorial fields', () => {
  it('accepts a media image key and trims the description', () => {
    const parsed = parse({
      image_key: ' media/0123456789abcdef0123.webp ',
      description: '  Woven in the high valleys.  ',
    });

    expect(parsed).toEqual({
      data: {
        name: 'Himalayan Style',
        slugInput: '',
        parentPublicId: null,
        imageKey: 'media/0123456789abcdef0123.webp',
        description: 'Woven in the high valleys.',
      },
    });
  });

  it('stores blank editorial fields as null', () => {
    const parsed = parse({ image_key: '   ', description: '   ' });
    if ('error' in parsed) throw new Error(parsed.error);

    expect(parsed.data.imageKey).toBeNull();
    expect(parsed.data.description).toBeNull();
  });

  it('lets the no-JS remove checkbox clear the stored image key', () => {
    const parsed = parse({ image_key: 'media/old.webp', remove_image: '1' });
    if ('error' in parsed) throw new Error(parsed.error);

    expect(parsed.data.imageKey).toBeNull();
  });

  it('bounds the description and rejects unsafe image keys', () => {
    expect(parse({ description: 'x'.repeat(CATEGORY_DESCRIPTION_MAX + 1) })).toEqual({
      error: `Category description must be ${CATEGORY_DESCRIPTION_MAX} characters or fewer.`,
    });
    expect(parse({ image_key: 'media/bad\nkey.webp' })).toEqual({
      error: 'Invalid category image.',
    });
    expect(parse({ image_key: 'x'.repeat(513) })).toEqual({
      error: 'Invalid category image.',
    });
    expect(parse({ name: 'x'.repeat(CATEGORY_NAME_MAX + 1) })).toEqual({
      error: `Category name must be ${CATEGORY_NAME_MAX} characters or fewer.`,
    });
    expect('data' in parse({ name: 'x'.repeat(CATEGORY_NAME_MAX) })).toBe(true);
  });
});
