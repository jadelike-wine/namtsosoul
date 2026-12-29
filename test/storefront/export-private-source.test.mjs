import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level guards (same rationale as gallery/button-source): the storage
// wiring is three one-line call sites with no unit seam. Export ZIPs contain
// full customer PII and must live in the private FILES bucket, never the
// public image bucket that /images serves; the /images route must whitelist
// the media/ prefix before its edge-cache lookup.
describe('shopify export private storage', () => {
  const sites = [
    'src/pages/api/admin/shopify/export.ts',
    'src/pages/api/admin/shopify/download.ts',
    'src/worker.ts',
  ];

  it('writes, reads, and cleans export ZIPs via the private file storage', () => {
    for (const file of sites) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).toContain('getFileStorage()');
      expect(source, file).not.toContain('getStorage()');
    }
  });

  it('whitelists the media/ prefix before the edge-cache lookup', () => {
    const route = readFileSync('src/pages/images/[...key].ts', 'utf8');
    const guard = route.indexOf('isPublicImageKey(key)');
    const cache = route.indexOf('cache.match(request)');
    expect(guard).toBeGreaterThan(-1);
    expect(cache).toBeGreaterThan(guard);
  });
});
