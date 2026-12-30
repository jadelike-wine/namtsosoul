import { describe, expect, it } from 'vitest';
import { securityHeaders, SECURITY_HEADER_DEFAULTS } from './securityHeaders';

describe('securityHeaders', () => {
  it('keeps the original hardening trio', () => {
    const h = securityHeaders('https:');
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-frame-options']).toBe('SAMEORIGIN');
    expect(h['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });

  it('isolates the opener context but allows checkout popups', () => {
    expect(securityHeaders('https:')['cross-origin-opener-policy']).toBe(
      'same-origin-allow-popups',
    );
  });

  it('defaults referrer-policy without overriding stricter page values', () => {
    const h = securityHeaders('https:');
    expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
    // Token pages (order/pay/account) set no-referrer; middleware must
    // treat this header as fill-if-absent, never overwrite.
    expect(SECURITY_HEADER_DEFAULTS.has('referrer-policy')).toBe(true);
  });

  it('denies device APIs the shop never uses, leaves payment alone', () => {
    const policy = securityHeaders('https:')['permissions-policy'];
    for (const feature of ['camera', 'microphone', 'geolocation', 'usb']) {
      expect(policy).toContain(`${feature}=()`);
    }
    expect(policy).not.toContain('payment');
    expect(policy).not.toContain('fullscreen');
    expect(policy).not.toContain('autoplay');
  });

  it('enforces only the CSP subset that cannot break checkout', () => {
    const csp = securityHeaders('https:')['content-security-policy'];
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain('upgrade-insecure-requests');
    // Resource directives stay report-only until inline script/style and
    // image hosts are pinned; form-action must not block the redirect
    // chain to hosted payment pages before every host is confirmed.
    expect(csp).not.toContain('script-src');
    expect(csp).not.toContain('form-action');
    expect(csp).not.toContain('default-src');
  });

  it('omits upgrade-insecure-requests on plain http (local dev)', () => {
    const csp = securityHeaders('http:')['content-security-policy'];
    expect(csp).not.toContain('upgrade-insecure-requests');
    expect(csp).toContain("frame-ancestors 'self'");
  });

  it('report-only policy covers Turnstile, GA and hosted checkout hosts', () => {
    const csp =
      securityHeaders('https:')['content-security-policy-report-only'];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain('https://challenges.cloudflare.com');
    expect(csp).toContain('https://www.googletagmanager.com');
    expect(csp).toContain('frame-src https://challenges.cloudflare.com');
    expect(csp).toContain('form-action');
    expect(csp).toContain('https://checkout.stripe.com');
    expect(csp).toContain('https://www.paypal.com');
  });

  it('collects report-only violations at /api/csp-report', () => {
    const h = securityHeaders('https:');
    const csp = h['content-security-policy-report-only'];
    expect(csp).toContain('report-uri /api/csp-report');
    expect(csp).toContain('report-to csp');
    expect(h['reporting-endpoints']).toBe('csp="/api/csp-report"');
    // Reporting directives never ride the enforced policy.
    expect(h['content-security-policy']).not.toContain('report-');
  });
});
