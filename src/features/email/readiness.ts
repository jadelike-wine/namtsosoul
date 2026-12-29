/**
 * Email "false readiness" guard (audits ⑧㉗).
 *
 * A stored Resend key (or the Cloudflare EMAIL binding) only proves a
 * credential exists — it says nothing about whether mail can reach real
 * customers. The shipped default sender is Resend's test address, which
 * Resend only delivers to the account owner's own inbox, so a shop that
 * pastes a key and leaves the sender blank looks "ready" in admin while
 * every customer confirmation silently fails. These pure predicates let
 * admin warn about that state and let the order page stop promising a
 * receipt that will never arrive.
 */

/** Resend's shared test sender; only delivers to the account owner. */
export const RESEND_TEST_SENDER = 'onboarding@resend.dev';

/** True when the effective sender is Resend's test address (any case). */
export function isTestSender(from: string | null | undefined): boolean {
  return (from ?? '').trim().toLowerCase() === RESEND_TEST_SENDER;
}

/** Hosts where a test sender is expected and must not warn. */
export function isDevHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'localhost' || host.startsWith('dev.') || host.endsWith('.localhost');
}

/**
 * Whether to warn that email is enabled with a credential but still on the
 * test sender, on a host that looks like production. Non-blocking: the
 * merchant may be mid-setup, mirroring the Stripe test-key warning.
 */
export function emailTestSenderWarning(input: {
  enabled: boolean;
  credentialReady: boolean;
  effectiveFrom: string | null | undefined;
  hostname: string;
}): boolean {
  return (
    input.enabled &&
    input.credentialReady &&
    isTestSender(input.effectiveFrom) &&
    !isDevHost(input.hostname)
  );
}

/**
 * Whether the order page may promise "a receipt is on its way". Requires a
 * configured provider (enabled + credential) AND a sender that can reach
 * customers — the test sender fails that even though a provider exists.
 * Delivery itself is still best-effort (bounce etc. is invisible), so this
 * gates the promise, it does not guarantee arrival.
 */
export function receiptPromiseAllowed(input: {
  providerConfigured: boolean;
  effectiveFrom: string | null | undefined;
}): boolean {
  return input.providerConfigured && !isTestSender(input.effectiveFrom);
}
