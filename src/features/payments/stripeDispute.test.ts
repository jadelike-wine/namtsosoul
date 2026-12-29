import { describe, expect, it } from 'vitest';
import { disputeInputFromStripe, STRIPE_DISPUTE_EVENTS } from './stripe';

describe('disputeInputFromStripe', () => {
  it('normalizes a dispute object, resolving string and expanded refs', () => {
    const input = disputeInputFromStripe('charge.dispute.created', 'evt_1', {
      id: 'dp_1',
      amount: 5000,
      currency: 'usd',
      status: 'needs_response',
      reason: 'fraudulent',
      charge: 'ch_1',
      payment_intent: { id: 'pi_1' },
      evidence_details: { due_by: 1798761600 },
    });
    expect(input).toEqual({
      eventId: 'evt_1',
      eventType: 'charge.dispute.created',
      providerDisputeId: 'dp_1',
      providerPaymentId: 'pi_1',
      providerChargeId: 'ch_1',
      amountCents: 5000,
      currency: 'usd',
      status: 'needs_response',
      reason: 'fraudulent',
      evidenceDueBy: new Date(1798761600 * 1000).toISOString(),
    });
  });

  it('tolerates missing fields without inventing values', () => {
    const input = disputeInputFromStripe('charge.dispute.closed', 'evt_2', { id: 'dp_2' });
    expect(input).toMatchObject({
      providerPaymentId: null,
      providerChargeId: null,
      amountCents: 0,
      currency: null,
      status: 'unknown',
      reason: null,
      evidenceDueBy: null,
    });
  });

  it('covers the dispute lifecycle events', () => {
    for (const type of [
      'charge.dispute.created',
      'charge.dispute.updated',
      'charge.dispute.closed',
      'charge.dispute.funds_withdrawn',
      'charge.dispute.funds_reinstated',
    ]) {
      expect(STRIPE_DISPUTE_EVENTS.has(type)).toBe(true);
    }
    expect(STRIPE_DISPUTE_EVENTS.has('charge.refunded')).toBe(false);
  });
});
