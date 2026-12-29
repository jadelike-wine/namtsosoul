import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Dev's image origin is not in the zone's Transformations allowed origins,
// so /cdn-cgi/image/ URLs 403 there (ERROR 9401). The dev config must keep
// transform URL generation off (direct /images/media/ originals), and the
// production config must not disable transforms.
describe('dev image transform kill switch', () => {
  const dev = readFileSync('wrangler.dev.jsonc', 'utf8');
  const prod = readFileSync('wrangler.jsonc', 'utf8');

  it('dev disables transform URLs and serves images through its own route', () => {
    expect(dev).toContain('"IMAGE_TRANSFORMS_ENABLED": "false"');
    expect(dev).toContain('"IMAGE_BASE_URL": "https://dev.kailashorigin.com/images"');
    expect(dev).toContain('"IMAGE_FALLBACK_BASE_URL": "https://images.kailashorigin.com"');
  });

  it('production keeps transforms enabled and has no fallback proxy', () => {
    expect(prod).not.toContain('"IMAGE_TRANSFORMS_ENABLED": "false"');
    expect(prod).not.toContain('IMAGE_FALLBACK_BASE_URL": "https');
  });
});
