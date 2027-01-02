import type { Order } from '../orders/db';
import { orderReference } from '../orders/number';
import type { EmailMessage } from './provider';
import { emailShell, emailButton, escapeHtml } from './layout';

/**
 * Two-stage journey emails for leg 1 (Tibet -> Hangzhou). This leg has no
 * tracking number, so these messages are the customer's only visibility —
 * each one says plainly that no tracking exists yet and what email comes
 * next, so silence never reads as a lost parcel. Leg 2 reuses the shipped
 * email (orderShippedEmail), which carries the international tracking number.
 */

const paragraphs = (lines: string[]): string =>
  lines
    .map(
      (line) =>
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.65;">${escapeHtml(line)}</p>`,
    )
    .join('');

function journeyEmail(
  order: Order,
  storeName: string,
  guestOrderUrl: string | null | undefined,
  copy: { subject: string; heading: string; body: string[] },
): EmailMessage {
  const num = orderReference(order.public_id);
  const orderUrl = guestOrderUrl ?? null;
  const text = [
    ...copy.body,
    '',
    `Warmly,`,
    `The ${storeName} team`,
    ...(orderUrl ? ['', `Order #${num}: ${orderUrl}`] : []),
  ].join('\n');
  const html = emailShell({
    storeName,
    preheader: copy.subject,
    heading: copy.heading,
    subheading: `Order #${num}`,
    body:
      paragraphs(copy.body) +
      (orderUrl ? emailButton(orderUrl, 'View your order') : ''),
  });
  return { to: order.email!, subject: copy.subject, html, text };
}

/** Leg 1 started: the piece has left Tibet for the Hangzhou studio. */
export function tibetShippedEmail(
  order: Order,
  storeName: string,
  guestOrderUrl?: string | null,
): EmailMessage {
  return journeyEmail(order, storeName, guestOrderUrl, {
    subject: 'Your piece is on its way from Tibet',
    heading: 'On its way from Tibet',
    body: [
      'Good news — your piece has left Tibet and is on its way to our Hangzhou studio. It was handmade in the Himalayas, and it is now travelling the first leg of its journey to you.',
      'This leg has no tracking number, so you will not see it move online. That is normal for the route from Tibet. We will email you again the moment it arrives in Hangzhou, and once more when it leaves for your country with an international tracking number.',
      'Every step is handled with care. If anything is on your mind, just reply to this email — we are always glad to help.',
    ],
  });
}

/** Leg 1 done: the piece is in Hangzhou, being checked and packed. */
export function hangzhouReceivedEmail(
  order: Order,
  storeName: string,
  guestOrderUrl?: string | null,
): EmailMessage {
  return journeyEmail(order, storeName, guestOrderUrl, {
    subject: 'Your piece has arrived in Hangzhou',
    heading: 'Arrived in Hangzhou',
    body: [
      'Just a quick note to let you know your piece has arrived safely at our Hangzhou studio. We are taking good care of it.',
      'Next, we will give it a final hand inspection — checking the finish, the stones and every detail — before packing it carefully for the journey ahead. Then it will be on its way to you.',
      'Your next email will carry your international tracking number, so you will be able to follow it all the way to your door. If you have any questions in the meantime, just reply and we will be glad to help.',
    ],
  });
}
