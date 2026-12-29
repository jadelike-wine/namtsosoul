import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUPPORT_EMAIL,
  resolveSupportEmail,
  supportMailto,
} from './supportContact';

describe('resolveSupportEmail', () => {
  it('admin reply-to wins over config and default', () => {
    expect(
      resolveSupportEmail({
        settingsReplyTo: 'help@shop.example',
        configReplyTo: 'config@shop.example',
      }),
    ).toBe('help@shop.example');
  });

  it('falls back to config reply-to, then the published default', () => {
    expect(resolveSupportEmail({ configReplyTo: 'config@shop.example' })).toBe(
      'config@shop.example',
    );
    expect(resolveSupportEmail({})).toBe(DEFAULT_SUPPORT_EMAIL);
    expect(resolveSupportEmail({ settingsReplyTo: null, configReplyTo: '' })).toBe(
      DEFAULT_SUPPORT_EMAIL,
    );
  });

  it('ignores implausible values instead of publishing them', () => {
    expect(
      resolveSupportEmail({ settingsReplyTo: 'not-an-email', configReplyTo: 'a@b' }),
    ).toBe(DEFAULT_SUPPORT_EMAIL);
    expect(resolveSupportEmail({ settingsReplyTo: '  help@shop.example  ' })).toBe(
      'help@shop.example',
    );
  });
});

describe('supportMailto', () => {
  it('bare mailto without subject', () => {
    expect(supportMailto('help@shop.example')).toBe('mailto:help@shop.example');
    expect(supportMailto('help@shop.example', '  ')).toBe('mailto:help@shop.example');
  });

  it('prefills an encoded subject and strips CR/LF', () => {
    expect(supportMailto('help@shop.example', 'Help with order #123')).toBe(
      'mailto:help@shop.example?subject=Help%20with%20order%20%23123',
    );
    expect(supportMailto('help@shop.example', 'a\r\nb')).toContain('subject=a%20b');
  });
});
