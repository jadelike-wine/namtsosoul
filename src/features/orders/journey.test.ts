import { describe, expect, it } from 'vitest';
import {
  canAdvanceJourney,
  journeyStage,
  journeySteps,
  nextJourneyAction,
  type JourneyStage,
} from './journey';

describe('journeyStage', () => {
  it('defaults to preparing when nothing is stored', () => {
    expect(journeyStage({})).toBe('preparing');
    expect(journeyStage({ journey_stage: null, fulfillment_status: null })).toBe('preparing');
    expect(journeyStage({ journey_stage: 'unfulfilled' })).toBe('preparing');
  });

  it('maps the stored stage-1 values', () => {
    expect(journeyStage({ journey_stage: 'tibet_shipped' })).toBe('tibet_shipped');
    expect(journeyStage({ journey_stage: 'hangzhou_received' })).toBe('hangzhou_received');
  });

  it('fulfilled always wins over any journey stage', () => {
    expect(journeyStage({ journey_stage: 'preparing', fulfillment_status: 'fulfilled' })).toBe(
      'shipped',
    );
    expect(journeyStage({ journey_stage: 'tibet_shipped', fulfillment_status: 'fulfilled' })).toBe(
      'shipped',
    );
    expect(
      journeyStage({ journey_stage: 'hangzhou_received', fulfillment_status: 'fulfilled' }),
    ).toBe('shipped');
    expect(journeyStage({ fulfillment_status: 'fulfilled' })).toBe('shipped');
  });

  it('unknown stored values fall back to preparing', () => {
    expect(journeyStage({ journey_stage: 'shipped' })).toBe('preparing');
    expect(journeyStage({ journey_stage: 'bogus' })).toBe('preparing');
    expect(journeyStage({ journey_stage: '', fulfillment_status: 'pending' })).toBe('preparing');
  });
});

describe('nextJourneyAction', () => {
  it('walks the stage-1 steps and stops at hangzhou_received', () => {
    expect(nextJourneyAction('preparing')).toBe('tibet_shipped');
    expect(nextJourneyAction('tibet_shipped')).toBe('hangzhou_received');
    expect(nextJourneyAction('hangzhou_received')).toBeNull();
    expect(nextJourneyAction('shipped')).toBeNull();
  });
});

describe('canAdvanceJourney', () => {
  it('allows only the exact next step', () => {
    expect(canAdvanceJourney('preparing', 'tibet_shipped')).toBe(true);
    expect(canAdvanceJourney('tibet_shipped', 'hangzhou_received')).toBe(true);
  });

  it('refuses skipping, repeating, and anything after shipped', () => {
    expect(canAdvanceJourney('preparing', 'hangzhou_received')).toBe(false);
    expect(canAdvanceJourney('tibet_shipped', 'tibet_shipped')).toBe(false);
    expect(canAdvanceJourney('hangzhou_received', 'tibet_shipped')).toBe(false);
    expect(canAdvanceJourney('hangzhou_received', 'hangzhou_received')).toBe(false);
    expect(canAdvanceJourney('shipped', 'tibet_shipped')).toBe(false);
    expect(canAdvanceJourney('shipped', 'hangzhou_received')).toBe(false);
  });
});

describe('journeySteps', () => {
  const states = (stage: JourneyStage) => journeySteps(stage).map((s) => s.state);

  it('lists the four steps in order with labels', () => {
    const steps = journeySteps('preparing');
    expect(steps.map((s) => s.key)).toEqual([
      'preparing',
      'tibet_shipped',
      'hangzhou_received',
      'shipped',
    ]);
    expect(steps[0].labelEn).toBe('Preparing');
    expect(steps[1].labelEn).toBe('On its way from Tibet');
    expect(steps[2].labelEn).toBe('Arrived in Hangzhou');
    expect(steps[3].labelEn).toBe('Shipped to you');
    expect(steps.every((s) => s.labelZh.length > 0)).toBe(true);
  });

  it('marks earlier steps done, current current, later upcoming', () => {
    expect(states('preparing')).toEqual(['current', 'upcoming', 'upcoming', 'upcoming']);
    expect(states('tibet_shipped')).toEqual(['done', 'current', 'upcoming', 'upcoming']);
    expect(states('hangzhou_received')).toEqual(['done', 'done', 'current', 'upcoming']);
    expect(states('shipped')).toEqual(['done', 'done', 'done', 'current']);
  });
});
