import { describe, expect, it } from 'vitest';
import { buildWebManifest, shortName, THEME_COLOR } from './manifest';

describe('buildWebManifest', () => {
  it('carries the runtime store name, not a baked-in one', () => {
    const manifest = buildWebManifest('Kailash Origin');
    expect(manifest.name).toBe('Kailash Origin');
    expect(manifest.short_name).toBe('Kailash');
    expect(manifest.description).toBe('Shop Kailash Origin.');
  });

  it('is installable-shaped: standalone, scoped, themed, iconed', () => {
    const manifest = buildWebManifest('Kailash Origin');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.theme_color).toBe(THEME_COLOR);
    expect(manifest.background_color).toBe(THEME_COLOR);
    // Chromium installability wants 192 + 512; maskable is separate so
    // Android adaptive shapes never crop the "any" artwork.
    expect(manifest.icons).toContainEqual(
      expect.objectContaining({ sizes: '192x192', purpose: 'any' }),
    );
    expect(manifest.icons).toContainEqual(
      expect.objectContaining({ sizes: '512x512', purpose: 'any' }),
    );
    expect(manifest.icons).toContainEqual(
      expect.objectContaining({ sizes: '512x512', purpose: 'maskable' }),
    );
  });

  it('falls back instead of emitting an empty name', () => {
    expect(buildWebManifest('   ').name).toBe('Shop');
  });
});

describe('shortName', () => {
  it('keeps short names whole', () => {
    expect(shortName('Kailash')).toBe('Kailash');
    expect(shortName('冈仁波齐商店')).toBe('冈仁波齐商店');
  });

  it('keeps whole words within the home-screen budget', () => {
    expect(shortName('Kailash Origin Store')).toBe('Kailash');
    expect(shortName('My Very Long Shop Name')).toBe('My Very Long');
  });

  it('hard-truncates a single over-long word', () => {
    expect(shortName('Supercalifragilistic')).toBe('Supercalifra');
  });
});
