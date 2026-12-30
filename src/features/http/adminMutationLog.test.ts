import { describe, expect, it } from 'vitest';
import { adminMutationLog } from './adminMutationLog';

describe('adminMutationLog', () => {
  it('logs a successful admin mutation with method, masked path, status, request id', () => {
    expect(
      adminMutationLog({
        method: 'POST',
        pathname: '/api/admin/products/42',
        status: 303,
        requestId: 'req-12345678',
      }),
    ).toEqual({
      event: 'admin_mutation',
      method: 'POST',
      path: '/api/admin/products/42',
      status: 303,
      request_id: 'req-12345678',
    });
    // Opaque id segments are masked by maskLogPath, never written raw.
    expect(
      adminMutationLog({
        method: 'delete',
        pathname: '/api/admin/media/00000000-0000-4000-8000-000000000000',
        status: 200,
      }),
    ).toEqual({
      event: 'admin_mutation',
      method: 'DELETE',
      path: '/api/admin/media/[redacted]',
      status: 200,
    });
  });

  it('records the actor only when a verified identity is present and log-safe', () => {
    const base = { method: 'PUT', pathname: '/api/admin/navigation', status: 200 };
    expect(adminMutationLog({ ...base, actor: 'ops@example.com' })).toMatchObject({
      actor: 'ops@example.com',
    });
    // Password mode / local dev: no identity known, none fabricated.
    expect(adminMutationLog(base)).not.toHaveProperty('actor');
    expect(adminMutationLog({ ...base, actor: '  ' })).not.toHaveProperty('actor');
    expect(adminMutationLog({ ...base, actor: 'a b@example.com\ninjected' })).not.toHaveProperty(
      'actor',
    );
  });

  it('stays silent for reads, failures, and non-admin paths', () => {
    const base = { method: 'POST', pathname: '/api/admin/products', status: 200 };
    expect(adminMutationLog({ ...base, method: 'GET' })).toBeNull();
    expect(adminMutationLog({ ...base, method: 'HEAD' })).toBeNull();
    expect(adminMutationLog({ ...base, status: 400 })).toBeNull();
    expect(adminMutationLog({ ...base, status: 401 })).toBeNull();
    expect(adminMutationLog({ ...base, status: 500 })).toBeNull();
    expect(adminMutationLog({ ...base, pathname: '/api/cart' })).toBeNull();
    expect(adminMutationLog({ ...base, pathname: '/admin/products' })).toBeNull();
    expect(adminMutationLog({ ...base, pathname: '/api/administrator' })).toBeNull();
  });
});
