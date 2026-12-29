import { describe, it, expect } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { getStoreSettings } from './db';

/** Minimal stand-in for the single `SELECT key, value FROM settings` read. */
function fakeDb(rows: Array<{ key: string; value: string }>): D1Database {
  return {
    prepare: () => ({
      all: async () => ({ results: rows }),
    }),
  } as unknown as D1Database;
}

describe('getStoreSettings — logo', () => {
  it('is null when unset, so the header falls back to the text store name', async () => {
    const settings = await getStoreSettings(fakeDb([]));
    expect(settings.logoImageKey).toBeNull();
  });

  it('returns the stored object key', async () => {
    const settings = await getStoreSettings(
      fakeDb([{ key: 'logo_image_key', value: 'media/logo.webp' }]),
    );
    expect(settings.logoImageKey).toBe('media/logo.webp');
  });

  it('does not disturb the other overlay settings', async () => {
    const settings = await getStoreSettings(
      fakeDb([
        { key: 'logo_image_key', value: 'media/logo.webp' },
        { key: 'store_name', value: 'Test Shop' },
        { key: 'cart_enabled', value: '0' },
      ]),
    );
    expect(settings.storeName).toBe('Test Shop');
    expect(settings.cartEnabled).toBe(false);
    expect(settings.logoImageKey).toBe('media/logo.webp');
  });
});

it.each([
  ['cloudflare-home', 'cloudflare-home'],
  ['cloudflare', 'cloudflare'],
  ['unknown', 'original'],
])('parses the stored image delivery mode %s', async (value, expected) => {
  const settings = await getStoreSettings(fakeDb([{ key: 'image_delivery', value }]));
  expect(settings.imageDelivery).toBe(expected);
});

describe('product story display switch',()=>{
 it('defaults off and accepts only the explicit enabled value',async()=>{
  expect((await getStoreSettings(fakeDb([]))).productStoryBlocksEnabled).toBe(false);
  expect((await getStoreSettings(fakeDb([{key:'product_story_blocks_enabled',value:'1'}]))).productStoryBlocksEnabled).toBe(true);
  expect((await getStoreSettings(fakeDb([{key:'product_story_blocks_enabled',value:'0'}]))).productStoryBlocksEnabled).toBe(false);
 });
});

describe('image delivery transform kill switch', () => {
  it.each(['cloudflare-home', 'cloudflare'])(
    'overrides stored %s to originals when transforms are disabled (dev)',
    async (value) => {
      const settings = await getStoreSettings(fakeDb([{ key: 'image_delivery', value }]), false);
      expect(settings.imageDelivery).toBe('original');
    },
  );

  it('keeps the stored mode when transforms are enabled (production default)', async () => {
    const settings = await getStoreSettings(
      fakeDb([{ key: 'image_delivery', value: 'cloudflare-home' }]),
      true,
    );
    expect(settings.imageDelivery).toBe('cloudflare-home');
  });
});
