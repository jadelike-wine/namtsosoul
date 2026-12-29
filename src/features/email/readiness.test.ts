import { describe, expect, it } from 'vitest';
import {
  emailTestSenderWarning,
  isDevHost,
  isTestSender,
  receiptPromiseAllowed,
} from './readiness';

describe('isTestSender', () => {
  it('matches the Resend test sender regardless of case/space', () => {
    expect(isTestSender('onboarding@resend.dev')).toBe(true);
    expect(isTestSender(' Onboarding@Resend.dev ')).toBe(true);
  });
  it('does not match a real sender or blank', () => {
    expect(isTestSender('hello@kailashorigin.com')).toBe(false);
    expect(isTestSender('')).toBe(false);
    expect(isTestSender(null)).toBe(false);
    expect(isTestSender(undefined)).toBe(false);
  });
});

describe('emailTestSenderWarning', () => {
  const base = {
    enabled: true,
    credentialReady: true,
    effectiveFrom: 'onboarding@resend.dev',
    hostname: 'kailashorigin.com',
  };
  it('warns when enabled with a key but still on the test sender in prod', () => {
    expect(emailTestSenderWarning(base)).toBe(true);
  });
  it('stays quiet on dev/local hosts, when off, or without a credential', () => {
    expect(emailTestSenderWarning({ ...base, hostname: 'dev.kailashorigin.com' })).toBe(false);
    expect(emailTestSenderWarning({ ...base, hostname: 'localhost' })).toBe(false);
    expect(emailTestSenderWarning({ ...base, enabled: false })).toBe(false);
    expect(emailTestSenderWarning({ ...base, credentialReady: false })).toBe(false);
  });
  it('stays quiet once a real sender is set', () => {
    expect(emailTestSenderWarning({ ...base, effectiveFrom: 'hello@kailashorigin.com' })).toBe(false);
  });
});

describe('receiptPromiseAllowed', () => {
  it('requires a configured provider and a customer-reachable sender', () => {
    expect(receiptPromiseAllowed({ providerConfigured: true, effectiveFrom: 'a@b.com' })).toBe(true);
    expect(
      receiptPromiseAllowed({ providerConfigured: true, effectiveFrom: 'onboarding@resend.dev' }),
    ).toBe(false);
    expect(receiptPromiseAllowed({ providerConfigured: false, effectiveFrom: 'a@b.com' })).toBe(false);
  });
});

describe('isDevHost', () => {
  it('recognizes dev and localhost only', () => {
    expect(isDevHost('dev.example.com')).toBe(true);
    expect(isDevHost('localhost')).toBe(true);
    expect(isDevHost('example.com')).toBe(false);
    expect(isDevHost('devil.example.com')).toBe(false);
  });
});
