import { describe, expect, it } from 'vitest';
import { CATALOG_API_VERSION, catalogJson, catalogPreflight } from './http';

describe('catalogJson', () => {
  it('stamps the API version on object responses', async () => {
    const response = catalogJson({ products: [], total: 0 });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    await expect(response.json()).resolves.toEqual({
      api_version: CATALOG_API_VERSION,
      products: [],
      total: 0,
    });
  });

  it('stamps error objects and preserves their status', async () => {
    const response = catalogJson({ error: 'Product not found' }, 404);
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      api_version: CATALOG_API_VERSION,
      error: 'Product not found',
    });
  });

  it('leaves non-object bodies untouched', async () => {
    await expect(catalogJson(['a']).json()).resolves.toEqual(['a']);
    expect(catalogPreflight().status).toBe(204);
  });
});
