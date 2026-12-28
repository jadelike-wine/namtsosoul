import { describe, expect, it, vi } from 'vitest';
import {
  isPlausibleEmail,
  sanitizeHeader,
  withDefaultReplyTo,
  type EmailMessage,
  type EmailProvider,
} from './provider';
import { createResendEmail } from './resend';
import { createCloudflareEmail, type EmailBinding } from './cloudflare';

const msg = (over: Partial<EmailMessage> = {}): EmailMessage => ({
  to: 'buyer@example.com',
  subject: 'Your order',
  html: '<p>hi</p>',
  text: 'hi',
  ...over,
});

describe('withDefaultReplyTo', () => {
  it('injects the store reply-to when the message has none', async () => {
    const sent: EmailMessage[] = [];
    const inner: EmailProvider = { send: async (m) => void sent.push(m) };
    await withDefaultReplyTo(inner, 'support@shop.example').send(msg());
    expect(sent[0].replyTo).toBe('support@shop.example');
  });

  it('keeps a message-level reply-to (owner alert replies to the buyer)', async () => {
    const sent: EmailMessage[] = [];
    const inner: EmailProvider = { send: async (m) => void sent.push(m) };
    await withDefaultReplyTo(inner, 'support@shop.example').send(
      msg({ replyTo: 'buyer@example.com' }),
    );
    expect(sent[0].replyTo).toBe('buyer@example.com');
  });

  it('ignores an implausible configured address instead of failing sends', async () => {
    const sent: EmailMessage[] = [];
    const inner: EmailProvider = { send: async (m) => void sent.push(m) };
    await withDefaultReplyTo(inner, 'not-an-address').send(msg());
    expect(sent[0].replyTo).toBeUndefined();
  });
});

describe('header hygiene', () => {
  it('strips CR/LF from header values', () => {
    expect(sanitizeHeader('Shop\r\nBcc: evil@example.com')).toBe(
      'Shop Bcc: evil@example.com',
    );
  });

  it('recognises plausible addresses only', () => {
    expect(isPlausibleEmail('a@b.co')).toBe(true);
    expect(isPlausibleEmail('a@b')).toBe(false);
    expect(isPlausibleEmail(null)).toBe(false);
  });
});

describe('adapters carry reply-to', () => {
  it('resend sends reply_to and a sanitised subject/from-name', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response('{}', { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      const provider = createResendEmail('key', {
        email: 'orders@shop.example',
        name: 'Shop\nName',
      });
      await provider.send(msg({ replyTo: 'support@shop.example', subject: 'Hi\r\nthere' }));
      const body = JSON.parse(fetchMock.mock.calls[0]![1]!.body as string);
      expect(body.reply_to).toBe('support@shop.example');
      expect(body.subject).toBe('Hi there');
      expect(body.from).toBe('Shop Name <orders@shop.example>');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('cloudflare passes replyTo through and drops an implausible one', async () => {
    const calls: unknown[] = [];
    const binding: EmailBinding = {
      send: async (m) => void calls.push(m),
    };
    const provider = createCloudflareEmail(binding, {
      email: 'orders@shop.example',
      name: 'Shop',
    });
    await provider.send(msg({ replyTo: 'support@shop.example' }));
    await provider.send(msg({ replyTo: 'nope' }));
    expect(calls[0]).toMatchObject({ replyTo: 'support@shop.example' });
    expect(calls[1]).not.toHaveProperty('replyTo');
  });
});
