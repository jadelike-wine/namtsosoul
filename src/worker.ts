import { handle } from '@astrojs/cloudflare/handler';
import { env } from 'cloudflare:workers';
import { sweepStaleNotifications } from './features/email/outbox';
import { releaseExpiredReservations } from './features/orders/reservations';
import { getSetting, getStoreSettings } from './features/settings/db';
import { getStorage } from './features/storage';
import { cleanupExpiredExports } from './features/shopify/export';
import { redirectStoreHost } from './features/http/redirectStoreHost';
import { devGateDecision } from './features/auth/devGate';
import { sweepCustomerAuth } from './features/auth/customerCredentials';

import { effectivePayPalSettings, paypalConfig } from './features/payments/paypal/api';
import { sweepPayPalCheckouts } from './features/payments/paypal/orders';

/**
 * Worker entrypoint.
 *
 * `fetch` is Astro's, unchanged — this file exists only so the Worker can also
 * export `scheduled`. (Astro's adapter generates the entry otherwise; the
 * wrangler `main` pointing here is what swaps it. See the Cloudflare adapter's
 * custom-entrypoint docs.)
 *
 * WHY a cron at all: every recurring job in minshop was previously driven by
 * incoming traffic — the notification sweep piggybacks on live settlements, and
 * expired inventory holds are released by the NEXT shopper's reservation. That
 * inverts the risk: the quieter the store, the longer a failed confirmation
 * email goes unretried and the longer sold-out-looking stock stays locked. A
 * store with one order a day could sit a full day in that state.
 *
 * Everything here is idempotent and bounded, because a cron can overlap a live
 * request doing the same work: the notification claim is a conditional UPDATE,
 * and reservation release is guarded per row. Nothing below is exclusive to the
 * cron — it is the same code the request paths call, just on a clock.
 */
async function runScheduledSweeps(): Promise<void> {
  const db = env.DB;

  // Inventory first: it needs no configuration and it is the one that silently
  // costs sales, since held stock reads as sold out to every shopper.
  try {
    await releaseExpiredReservations(db, 50);
  } catch (err) {
    console.error('Scheduled reservation sweep failed:', err);
  }

  try {
    const savedPayPal = (await getStoreSettings(db)).paypalCheckout;
    const origin = env.CANONICAL_ORIGIN ?? await getSetting(db, 'store_url') ?? '';
    const config = origin ? paypalConfig(env, origin, savedPayPal, true) : null;
    const allowCapture = !!config && effectivePayPalSettings(env, savedPayPal).enabled;
    await sweepPayPalCheckouts(config, origin, allowCapture);
  } catch {
    console.error('Scheduled PayPal sweep failed');
  }

  // Notification retry needs an origin to build order links with, and a cron
  // has no request to take one from. rememberStoreUrl records it from live
  // traffic; until a first order has flowed there is nothing queued to retry
  // anyway, so skipping is correct rather than merely safe. Never guess here —
  // a wrong origin sends real customers dead links.
  try {
    // Canonical origin first (same as the PayPal sweep above): store_url is
    // learned from whichever host last settled, which may be a preview or
    // alternate host whose links should not reach customers.
    const origin = env.CANONICAL_ORIGIN ?? (await getSetting(db, 'store_url'));
    if (origin) {
      await sweepStaleNotifications(db, origin);
    }
  } catch (err) {
    console.error('Scheduled notification sweep failed:', err);
  }
  // Migration export sweep: private R2 ZIPs expire (30 days) so a leaked
  // signed link can never outlive its usefulness and the bucket stays small.
  // The audit row stays (status 'cleaned'); only the object is deleted.
  try {
    const n = await cleanupExpiredExports(env.DB, getStorage(), 30);
    if (n > 0) console.info(`Scheduled export sweep cleaned ${n} expired ZIP(s).`);
  } catch (err) {
    console.error('Scheduled export sweep failed:', err);
  }

  try {
    await sweepCustomerAuth(db);
  } catch (err) {
    console.error('Scheduled customer authentication sweep failed:', err);
  }
}

export default {
  async fetch(request, env, ctx) {
    // Dev-site gate first, before any routing: the dev hostname is behind
    // shared-password Basic Auth (username `team`, password = the
    // DEV_SITE_PASSWORD Worker secret) so crawlers and passers-by cannot read
    // the staging storefront, while team browsers and AI automation just send
    // an Authorization header. Fail-closed: no secret set means locked (503),
    // never public. Production hostnames pass straight through. Only the
    // signature-verified payment webhooks are exempt (see devGate.ts).
    const url = new URL(request.url);
    const gate = devGateDecision({
      hostname: url.hostname,
      pathname: url.pathname,
      authorization: request.headers.get('authorization'),
      password: env.DEV_SITE_PASSWORD,
    });
    if (gate.action === 'locked') {
      return new Response('Dev site locked: DEV_SITE_PASSWORD secret is not configured.', {
        status: 503,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex, nofollow' },
      });
    }
    if (gate.action === 'unauthorized') {
      return new Response('Authentication required.', {
        status: 401,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'www-authenticate': 'Basic realm="kailashorigin dev", charset="UTF-8"',
          'x-robots-tag': 'noindex, nofollow',
        },
      });
    }
    const response = await (redirectStoreHost(request) ?? handle(request, env, ctx));
    // Dev environment: keep every page out of search indexes, on top of
    // the disallow-all robots.txt. Production hostnames are untouched.
    if (new URL(request.url).hostname.startsWith('dev.')) {
      const headers = new Headers(response.headers);
      headers.set('x-robots-tag', 'noindex, nofollow');
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    return response;
  },

  // Each sweep catches its own errors, so one failing job never strands the
  // others. waitUntil keeps the invocation alive for the whole pass.
  scheduled(_controller, _env, ctx) {
    ctx.waitUntil(runScheduledSweeps());
  },
  // Bindings are reached through the `cloudflare:workers` env import (as every
  // other module here does), so the handler itself needs no Env generic.
} satisfies ExportedHandler<Cloudflare.Env>;
