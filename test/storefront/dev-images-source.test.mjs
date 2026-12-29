import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Regression guard for the dev broken-image incident: dev uploads land in the
// dev R2 bucket, so dev image URLs must resolve through the dev Worker's own
// /images route (IMAGE_BASE_URL), with copied-from-production keys proxied
// from the production image domain on a bucket miss
// (IMAGE_FALLBACK_BASE_URL, features/media/fallback.ts). Pointing the dev
// base back at production's domain renders the copied catalog and 404s every
// dev upload; dropping the fallback does the reverse.
describe('dev image delivery config', () => {
  const dev = readFileSync('wrangler.dev.jsonc', 'utf8');
  const prod = readFileSync('wrangler.jsonc', 'utf8');

  it('serves dev uploads via the dev /images route with production fallback', () => {
    expect(dev).toContain('"IMAGE_BASE_URL": "https://dev.kailashorigin.com/images"');
    expect(dev).toContain('"IMAGE_FALLBACK_BASE_URL": "https://images.kailashorigin.com"');
  });

  it('keeps production on its image domain with no fallback proxying', () => {
    expect(prod).toContain('"IMAGE_BASE_URL": "https://images.kailashorigin.com"');
    expect(prod).not.toContain('IMAGE_FALLBACK_BASE_URL');
  });
});
