/**
 * Single source for the customer-facing support address (audits ⑫㉒).
 *
 * The address shoppers see used to be hardcoded in five templates while the
 * inbox customer replies actually land in was configurable in Admin →
 * Settings → Email (`email_reply_to`) — the two could drift apart silently,
 * splitting mail between a watched and an unwatched inbox. Now the display
 * address IS the configured reply-to: change it in admin and the footer,
 * product page, size guide, order page, 404 and search all follow.
 *
 * Fallback chain: admin `email_reply_to` → build-time `config.email.replyTo`
 * → the store's published default below. The owner notification address
 * (`email_notify_to`) is deliberately NOT in the chain: it may be a personal
 * inbox, and publishing it storefront-wide is a different decision than
 * receiving order alerts there. (It still receives replies via the email
 * layer's own fallback when no reply-to is set — that header is seen only by
 * someone who already got an order email.)
 *
 * Pure: callers pass the already-loaded settings/config values in, so the
 * shell model and templates stay renderable from props alone.
 */
export const DEFAULT_SUPPORT_EMAIL = 'service@kailashorigin.com';

const plausible = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed : null;
};

export function resolveSupportEmail(input: {
  /** Admin → Settings → Email reply-to (`email_reply_to`), if set. */
  settingsReplyTo?: string | null;
  /** Build-time `config.email.replyTo` default. */
  configReplyTo?: string | null;
}): string {
  return (
    plausible(input.settingsReplyTo) ??
    plausible(input.configReplyTo) ??
    DEFAULT_SUPPORT_EMAIL
  );
}

/**
 * mailto: link with an optional prefilled subject. Bare mailtos made the
 * customer supply all context (order number, product name) from scratch;
 * one missing order number costs a full 24–48h reply round-trip. Subject is
 * truncated so a long product name cannot produce an unwieldy link, and
 * CR/LF are stripped before encoding.
 */
export function supportMailto(email: string, subject?: string): string {
  const clean = subject?.replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
  return clean
    ? `mailto:${email}?subject=${encodeURIComponent(clean)}`
    : `mailto:${email}`;
}
