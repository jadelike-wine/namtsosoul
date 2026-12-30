import { describe, expect, it } from 'vitest';
import { CSP_REPORT_MAX_PER_REQUEST, parseCspReports } from './cspReport';

describe('parseCspReports', () => {
  it('parses the legacy report-uri shape, host/path only', () => {
    const out = parseCspReports({
      'csp-report': {
        'document-uri': 'https://kailashorigin.com/order/abc123token?x=1',
        'blocked-uri': 'https://evil.example/payload.js?y=2',
        'violated-directive': "script-src 'self'",
        'effective-directive': 'script-src',
        disposition: 'report',
        'script-sample': 'alert(1)',
      },
    });
    expect(out).toEqual([
      {
        directive: 'script-src',
        blockedHost: 'evil.example',
        documentPath: '/order/[redacted]',
        disposition: 'report',
      },
    ]);
  });

  it('parses the Reporting API shape and skips other report types', () => {
    const out = parseCspReports([
      { type: 'deprecation', url: 'https://kailashorigin.com/', body: {} },
      {
        type: 'csp-violation',
        url: 'https://kailashorigin.com/products/mug',
        body: {
          documentURL: 'https://kailashorigin.com/products/mug',
          blockedURL: 'inline',
          effectiveDirective: 'style-src',
          disposition: 'report',
        },
      },
    ]);
    expect(out).toEqual([
      {
        directive: 'style-src',
        blockedHost: 'inline',
        documentPath: '/products/mug',
        disposition: 'report',
      },
    ]);
  });

  it('rejects garbage directives and caps reports per request', () => {
    expect(parseCspReports(null)).toEqual([]);
    expect(parseCspReports('x')).toEqual([]);
    expect(
      parseCspReports({ 'csp-report': { 'effective-directive': '"><script>' } }),
    ).toEqual([]);
    const many = Array.from({ length: 50 }, () => ({
      type: 'csp-violation',
      body: { effectiveDirective: 'img-src', blockedURL: 'https://a.example/x.png' },
    }));
    expect(parseCspReports(many)).toHaveLength(CSP_REPORT_MAX_PER_REQUEST);
  });

  it('never logs arbitrary blocked text', () => {
    const [v] = parseCspReports({
      'csp-report': {
        'effective-directive': 'connect-src',
        'blocked-uri': 'not a url with spaces and "quotes"',
        disposition: 'bogus',
      },
    });
    expect(v.blockedHost).toBe('invalid');
    expect(v.disposition).toBe('report');
  });
});
