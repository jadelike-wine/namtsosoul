/**
 * Response hardening headers, applied by middleware to EVERY response
 * (storefront, admin, API, redirects, errors).
 *
 * CSP is staged deliberately:
 *  - Enforced: only directives that cannot break the shop — framing, base
 *    hijacking, and plugin/object embeds. Nothing here is meant to be
 *    embedded, and no page uses <object>/<embed>.
 *  - Report-only: the full resource policy (scripts/styles/images/connect).
 *    Inline scripts/styles are everywhere (Astro is:inline + component
 *    scripts), Turnstile and GA load third-party script, product imagery
 *    may live on a separate image host, and merchant Markdown can reference
 *    external images — enforcing this today would break checkout-adjacent
 *    flows. Report-only surfaces violations in the browser console so the
 *    policy can be tightened (nonces/hashes, pinned image hosts) and then
 *    promoted. Violations are collected at /api/csp-report
 *    (features/http/cspReport.ts) via report-uri + Reporting API, so the
 *    tightening above is driven by observed data, not console flashes.
 *  - form-action stays report-only for now: checkout forms POST same-origin
 *    and then redirect to hosted payment pages, and browsers check the
 *    redirect chain against form-action. The known hosted hosts are listed
 *    in the report-only policy; OpenNode's hosted host is not pinned in
 *    code (its API base is configurable), so enforcing before that host is
 *    confirmed could break that rail.
 */

const FORM_ACTION_HOSTS = [
  "'self'",
  'https://checkout.stripe.com',
  'https://www.paypal.com',
  'https://www.sandbox.paypal.com',
  'https://checkout.opennode.com',
].join(' ');

const REPORT_ONLY_CSP = [
  "default-src 'self'",
  // Astro inline/component scripts + Turnstile widget + GA gtag loader.
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://www.googletagmanager.com",
  "style-src 'self' 'unsafe-inline'",
  // Product imagery may be served from a separate image host and merchant
  // Markdown may reference external images; tighten once hosts are pinned.
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://challenges.cloudflare.com https://www.google-analytics.com https://*.google-analytics.com https://www.googletagmanager.com https://stats.g.doubleclick.net",
  // Turnstile renders its challenge in an iframe; nothing else frames.
  'frame-src https://challenges.cloudflare.com',
  "media-src 'self'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  `form-action ${FORM_ACTION_HOSTS}`,
  // Both delivery mechanisms: report-uri for older engines, report-to
  // (Reporting-Endpoints header below) for the Reporting API.
  'report-uri /api/csp-report',
  'report-to csp',
].join('; ');

/**
 * Headers for one response. `protocol` is the request URL protocol:
 * upgrade-insecure-requests is only sent over HTTPS so local http dev
 * (astro dev / wrangler preview on localhost) keeps working.
 *
 * referrer-policy is a DEFAULT: middleware must not overwrite a stricter
 * page-level value (order/pay/account pages set no-referrer because their
 * URLs carry tokens).
 */
export function securityHeaders(protocol: string): Record<string, string> {
  const enforcedCsp = [
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    ...(protocol === 'https:' ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
  return {
    'x-content-type-options': 'nosniff', // don't MIME-sniff responses
    'x-frame-options': 'SAMEORIGIN', // same-origin framing only (mobile-preview shell); external clickjacking still blocked
    // Isolate the browsing-context group from cross-origin openers
    // (Spectre-class window-reference leaks), while still allowing the
    // popups hosted checkout / wallet flows may open to talk back.
    'cross-origin-opener-policy': 'same-origin-allow-popups',
    'strict-transport-security': 'max-age=31536000; includeSubDomains', // force HTTPS for a year
    // Full URL same-origin, origin only cross-origin. Token pages override
    // with no-referrer (see above); this default stops path/query leakage
    // to external links (carriers, social) from ordinary pages.
    'referrer-policy': 'strict-origin-when-cross-origin',
    // The shop never uses these device APIs; deny them to every origin,
    // including embedded third-party frames (Turnstile). Payment, fullscreen
    // and autoplay are intentionally untouched (hosted checkout redirects,
    // gallery lightbox/video).
    'permissions-policy':
      'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), usb=()',
    'content-security-policy': enforcedCsp,
    'content-security-policy-report-only': REPORT_ONLY_CSP,
    'reporting-endpoints': 'csp="/api/csp-report"',
  };
}

/** Headers middleware may only fill in when the route did not set its own. */
export const SECURITY_HEADER_DEFAULTS: ReadonlySet<string> = new Set([
  'referrer-policy',
]);
