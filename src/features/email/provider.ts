/**
 * Email port (ports-and-adapters), mirroring PaymentProvider / StorageProvider.
 * App code sends a message; the adapter (Cloudflare `EMAIL` binding today) handles
 * delivery.
 */
export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * Where a customer's reply should land. The from-address is often a
   * send-only mailbox (or Resend's onboarding sender), so without this the
   * confirmation's "just reply to this email" goes nowhere. A message may set
   * its own (the owner notification replies to the customer); otherwise the
   * factory injects the store's configured reply-to. Adapters drop a value
   * that is not a plausible address rather than failing the whole send.
   */
  replyTo?: string;
  /**
   * Stable per-notification key (e.g. `customer-receipt/42`). Adapters that
   * support provider-side dedupe send it (Resend, 24h window); the Cloudflare
   * binding has no equivalent and ignores it — there the outbox's sent-marker
   * is the only duplicate protection, and at-least-once means a crash between
   * send and mark can duplicate. Optional so ad-hoc sends (test email) need
   * not invent one.
   */
  idempotencyKey?: string;
}

export interface EmailProvider {
  send(msg: EmailMessage): Promise<void>;
}

/** Loose address check, matching the one used for order emails. */
export const isPlausibleEmail = (value: string | null | undefined): value is string =>
  !!value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

/**
 * Header values (subject, from-name) can carry admin-typed text such as the
 * store name. CR/LF in a header is header injection; strip it at the adapter
 * edge so no builder has to remember.
 */
export const sanitizeHeader = (value: string): string =>
  value.replace(/[\r\n]+/g, ' ').trim();

/**
 * Wrap a provider so every message without its own reply-to gets the store's.
 * An implausible configured address is ignored (send without reply-to) —
 * a typo in Settings must not take down order email.
 */
export function withDefaultReplyTo(
  provider: EmailProvider,
  replyTo: string | null | undefined,
): EmailProvider {
  if (!isPlausibleEmail(replyTo)) return provider;
  const fallback = replyTo.trim();
  return {
    send: (msg) => provider.send(msg.replyTo ? msg : { ...msg, replyTo: fallback }),
  };
}
