import { describe, expect, it } from 'vitest';
import { devGateDecision } from './devGate';

const basic = (username: string, password: string) =>
  `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;

const dev = { hostname: 'dev.kailashorigin.com', pathname: '/', authorization: null, password: 's3cret' };

describe('devGateDecision', () => {
  it('never gates production hostnames', () => {
    expect(devGateDecision({ ...dev, hostname: 'kailashorigin.com', password: undefined }).action).toBe('allow');
    expect(devGateDecision({ ...dev, hostname: 'www.kailashorigin.com' }).action).toBe('allow');
  });

  it('fails closed on dev when the secret is not configured', () => {
    expect(devGateDecision({ ...dev, password: undefined }).action).toBe('locked');
    expect(devGateDecision({ ...dev, password: '' }).action).toBe('locked');
    expect(
      devGateDecision({ ...dev, password: undefined, authorization: basic('team', 'anything') }).action,
    ).toBe('locked');
  });

  it('rejects missing or wrong credentials on dev', () => {
    expect(devGateDecision(dev).action).toBe('unauthorized');
    expect(devGateDecision({ ...dev, authorization: basic('team', 'wrong') }).action).toBe('unauthorized');
    expect(devGateDecision({ ...dev, authorization: basic('admin', 's3cret') }).action).toBe('unauthorized');
    expect(devGateDecision({ ...dev, pathname: '/api/products' }).action).toBe('unauthorized');
    expect(devGateDecision({ ...dev, pathname: '/robots.txt' }).action).toBe('unauthorized');
    expect(devGateDecision({ ...dev, pathname: '/admin' }).action).toBe('unauthorized');
  });

  it('allows the fixed team username with the configured password', () => {
    expect(devGateDecision({ ...dev, authorization: basic('team', 's3cret') }).action).toBe('allow');
    // Passwords may themselves contain colons.
    expect(
      devGateDecision({ ...dev, password: 'a:b:c', authorization: basic('team', 'a:b:c') }).action,
    ).toBe('allow');
  });

  it('exempts signature-verified webhooks only', () => {
    for (const pathname of ['/api/webhook', '/api/webhook/stripe', '/api/paypal/webhook']) {
      expect(devGateDecision({ ...dev, pathname, password: undefined }).action).toBe('allow');
    }
    expect(devGateDecision({ ...dev, pathname: '/api/webhooks' }).action).toBe('unauthorized');
    expect(devGateDecision({ ...dev, pathname: '/api/paypal/checkout' }).action).toBe('unauthorized');
  });

  it('treats malformed Authorization headers as unauthorized, never throws', () => {
    for (const authorization of ['', 'Bearer token', 'Basic', 'Basic !!!not-base64!!!', 'Basic dGVhbQ==']) {
      expect(devGateDecision({ ...dev, authorization }).action).toBe('unauthorized');
    }
  });
});
