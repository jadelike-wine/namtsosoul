import { describe, expect, it } from 'vitest';
import type { Order } from '../orders/db';
import { hangzhouReceivedEmail, tibetShippedEmail } from './journeyEmail';

const order = {
  public_id: 'ord_zdpyy315je',
  email: 'buyer@example.com',
} as Order;

describe('journey emails', () => {
  it('tibet shipped: says no tracking on this leg and what comes next', () => {
    const msg = tibetShippedEmail(order, 'Kailash Origin', 'https://example.com/order/otk_x');
    expect(msg.to).toBe('buyer@example.com');
    expect(msg.subject).toContain('Tibet');
    expect(msg.text).toContain('no tracking number');
    expect(msg.text).toContain('Hangzhou');
    expect(msg.html).toContain('https://example.com/order/otk_x');
  });
  it('hangzhou received: promises the tracking email next', () => {
    const msg = hangzhouReceivedEmail(order, 'Kailash Origin', null);
    expect(msg.subject).toContain('Hangzhou');
    expect(msg.text).toContain('international tracking number');
    expect(msg.html).not.toContain('View your order');
  });
});
