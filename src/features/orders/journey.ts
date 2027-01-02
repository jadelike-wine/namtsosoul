/**
 * Two-stage shipping journey for orders that travel from Tibet through
 * Hangzhou before reaching the customer abroad.
 *
 * Stage 1 (Tibet -> Hangzhou) is email-only, so it is tracked by a
 * `journey_stage` column rather than a carrier tracking number. Stage 2
 * (Hangzhou -> customer) reuses the existing `fulfillment_status='fulfilled'`
 * plus `tracking_number`. Pure: no DB/env imports so the admin, the customer
 * page, and tests share one set of rules.
 */

export type JourneyStage = 'preparing' | 'tibet_shipped' | 'hangzhou_received' | 'shipped';

export type JourneyAction = 'tibet_shipped' | 'hangzhou_received';

const STAGE_ORDER: JourneyStage[] = [
  'preparing',
  'tibet_shipped',
  'hangzhou_received',
  'shipped',
];

const LABELS: Record<JourneyStage, { en: string; zh: string }> = {
  preparing: { en: 'Preparing', zh: '备货中' },
  tibet_shipped: { en: 'On its way from Tibet', zh: '已从西藏发出' },
  hangzhou_received: { en: 'Arrived in Hangzhou', zh: '已到达杭州' },
  shipped: { en: 'Shipped to you', zh: '已发货至您处' },
};

/**
 * Derive the customer-facing journey stage. `fulfilled` always wins: once
 * the parcel has shipped from Hangzhou to the buyer, the stage 1 value is
 * history and must not pull the display backwards.
 */
export function journeyStage(order: {
  journey_stage?: string | null;
  fulfillment_status?: string | null;
}): JourneyStage {
  if (order.fulfillment_status === 'fulfilled') return 'shipped';
  const raw = order.journey_stage;
  // Only the three pre-shipment stages are storable; anything unknown
  // (null, a retired value, a typo) falls back to the first step.
  if (raw === 'tibet_shipped' || raw === 'hangzhou_received') return raw;
  return 'preparing';
}

/**
 * The single stage-1 action available from the current stage, or null when
 * no journey action applies (Hangzhou received hands off to the existing
 * fulfill form; shipped is terminal).
 */
export function nextJourneyAction(stage: JourneyStage): JourneyAction | null {
  switch (stage) {
    case 'preparing':
      return 'tibet_shipped';
    case 'tibet_shipped':
      return 'hangzhou_received';
    default:
      return null;
  }
}

/**
 * Whether `action` may be applied from `stage`. Strictly the exact next
 * step: no skipping ahead, no repeating a step, nothing after shipped.
 */
export function canAdvanceJourney(stage: JourneyStage, action: JourneyAction): boolean {
  return nextJourneyAction(stage) === action;
}

export interface JourneyStep {
  key: JourneyStage;
  labelEn: string;
  labelZh: string;
  state: 'done' | 'current' | 'upcoming';
}

/**
 * The four-step timeline for display. Steps before the current stage are
 * done, the current stage is current, and later steps are upcoming; at
 * 'shipped' the shipped step itself is current with the earlier three done.
 */
export function journeySteps(stage: JourneyStage): JourneyStep[] {
  const currentIndex = STAGE_ORDER.indexOf(stage);
  return STAGE_ORDER.map((key, index) => ({
    key,
    labelEn: LABELS[key].en,
    labelZh: LABELS[key].zh,
    state: index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'upcoming',
  }));
}
