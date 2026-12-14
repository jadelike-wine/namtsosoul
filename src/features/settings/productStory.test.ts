import { describe, expect, it } from 'vitest';
import {
  PRODUCT_STORY_BLOCKS,
  PRODUCT_STORY_LIMITS,
  blankProductStory,
  blankStoryBlock,
  parseProductStory,
  productStoryImageKeys,
  safeStoryHref,
  serializeProductStory,
  storyBlockRenders,
  validateProductStory,
} from './productStory';

const document = (overrides: Partial<ReturnType<typeof blankProductStory>> = {}) => ({
  ...blankProductStory(),
  ...overrides,
});

describe('parseProductStory', () => {
  it('treats an absent or empty row as "not configured"', () => {
    expect(parseProductStory(null)).toEqual({ status: 'absent' });
    expect(parseProductStory('')).toEqual({ status: 'absent' });
  });

  it('reads a saved document and pads a short block list', () => {
    const stored = JSON.stringify({
      schema: 1,
      enabled: false,
      blocks: [{ eyebrow: 'Craft', title: 'Made to be kept', body: 'A note.' }],
    });
    const parsed = parseProductStory(stored);
    expect(parsed.status).toBe('valid');
    if (parsed.status !== 'valid') return;
    expect(parsed.config.enabled).toBe(false);
    expect(parsed.config.blocks).toHaveLength(PRODUCT_STORY_BLOCKS);
    expect(parsed.config.blocks[0]).toMatchObject({
      eyebrow: 'Craft',
      title: 'Made to be kept',
      body: 'A note.',
      imageKey: null,
    });
    expect(parsed.config.blocks[1]).toEqual(blankStoryBlock());
  });

  it('fails closed on corrupt, unsupported, or over-long documents', () => {
    expect(parseProductStory('{').status).toBe('invalid');
    expect(parseProductStory(JSON.stringify({ schema: 99, enabled: true, blocks: [] })).status).toBe(
      'invalid',
    );
    expect(
      parseProductStory(
        JSON.stringify({
          schema: 1,
          enabled: true,
          blocks: Array.from({ length: PRODUCT_STORY_BLOCKS + 1 }, blankStoryBlock),
        }),
      ).status,
    ).toBe('invalid');
    expect(
      parseProductStory(
        JSON.stringify({ schema: 1, enabled: true, blocks: [{ title: 'x'.repeat(81) }] }),
      ).status,
    ).toBe('invalid');
  });
});

describe('validateProductStory', () => {
  it('accepts an empty document — the section then renders nothing', () => {
    expect(validateProductStory(document())).toEqual([]);
    expect(storyBlockRenders(blankStoryBlock())).toBe(false);
  });

  it('requires alt text and text beside any image', () => {
    const imageOnly = document();
    imageOnly.blocks[0] = {
      ...blankStoryBlock(),
      imageKey: 'media/story.jpg',
      title: '   ',
      body: '',
      imageAlt: '',
    };
    const fields = validateProductStory(imageOnly).map((error) => error.field);
    expect(fields).toContain('imageAlt');
    expect(fields).toContain('title');

    const withAlt = structuredClone(imageOnly);
    withAlt.blocks[0]!.imageAlt = 'Hands weaving cord';
    expect(validateProductStory(withAlt).map((error) => error.field)).not.toContain('imageAlt');
  });

  it('rejects a half-configured link and unsafe schemes', () => {
    const halfLink = document();
    halfLink.blocks[0] = { ...blankStoryBlock(), title: 'Story', linkText: 'Read more' };
    expect(validateProductStory(halfLink).map((error) => error.field)).toContain('link');

    const unsafe = document();
    unsafe.blocks[0] = {
      ...blankStoryBlock(),
      title: 'Story',
      linkText: 'Read more',
      linkHref: 'javascript:alert(1)',
    };
    expect(validateProductStory(unsafe).map((error) => error.field)).toContain('link');
  });

  it('caps the copy lengths the editor can submit', () => {
    const tooLong = document();
    tooLong.blocks[0] = {
      ...blankStoryBlock(),
      title: 'x'.repeat(PRODUCT_STORY_LIMITS.title + 1),
    };
    expect(validateProductStory(tooLong)).not.toEqual([]);
  });
});

describe('safeStoryHref', () => {
  it('accepts same-site paths and http(s) URLs only', () => {
    expect(safeStoryHref('/pages/care')).toBe(true);
    expect(safeStoryHref('https://example.com/journal')).toBe(true);
    expect(safeStoryHref('http://example.com')).toBe(true);
    expect(safeStoryHref('//evil.example.com')).toBe(false);
    expect(safeStoryHref('javascript:alert(1)')).toBe(false);
    expect(safeStoryHref('data:text/html,hi')).toBe(false);
    expect(safeStoryHref('/pages\\care')).toBe(false);
    expect(safeStoryHref('')).toBe(false);
  });
});

describe('productStoryImageKeys', () => {
  it('finds every referenced key, even in a document that fails validation', () => {
    const raw = JSON.stringify({
      schema: 1,
      enabled: true,
      blocks: [
        { imageKey: 'media/a.jpg', title: 'x'.repeat(200) },
        { imageKey: ' media/b.jpg ' },
        { imageKey: '' },
      ],
    });
    expect(productStoryImageKeys(raw)).toEqual(['media/a.jpg', 'media/b.jpg']);
    expect(productStoryImageKeys('not json')).toEqual([]);
    expect(productStoryImageKeys(null)).toEqual([]);
  });
});

describe('serializeProductStory', () => {
  it('round-trips a valid document', () => {
    const doc = document({
      blocks: [{ ...blankStoryBlock(), title: 'Made to be kept', body: 'A note.' }, blankStoryBlock()],
    });
    const parsed = parseProductStory(serializeProductStory(doc));
    expect(parsed.status).toBe('valid');
    if (parsed.status === 'valid') {
      expect(parsed.config.blocks[0]!.title).toBe('Made to be kept');
    }
  });
});
