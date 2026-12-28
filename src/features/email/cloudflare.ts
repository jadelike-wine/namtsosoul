import { isPlausibleEmail, sanitizeHeader, type EmailProvider, type EmailMessage } from './provider';

/** Minimal shape of the Cloudflare `send_email` binding we use. */
export interface EmailBinding {
  send(message: {
    to: string;
    from: { email: string; name?: string };
    replyTo?: string;
    subject: string;
    html?: string;
    text?: string;
  }): Promise<unknown>;
}

/**
 * Cloudflare Email Sending adapter. The `from` address must be on a domain
 * onboarded via `wrangler email sending enable <domain>`.
 */
export function createCloudflareEmail(
  binding: EmailBinding,
  from: { email: string; name: string },
): EmailProvider {
  return {
    async send(msg: EmailMessage): Promise<void> {
      await binding.send({
        to: msg.to,
        from: { email: from.email, name: sanitizeHeader(from.name) || undefined },
        ...(isPlausibleEmail(msg.replyTo) ? { replyTo: msg.replyTo.trim() } : {}),
        subject: sanitizeHeader(msg.subject),
        html: msg.html,
        text: msg.text,
      });
    },
  };
}
