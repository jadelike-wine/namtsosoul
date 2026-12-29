import { formatMoney } from '../../money';

/**
 * Buy-box expectation copy (audit ①㉓): the decision point states shipping,
 * timing, and which rails can actually take money, instead of hiding all of
 * it behind the info drawer or the checkout. Pure so the wording rules are
 * unit-testable; the loader supplies config-derived facts only.
 */

/** Shopper-facing rail names. Demo is never a payment mark: it takes no
 *  money, and advertising it beside real rails invites a fake order. */
const RAIL_LABELS: Record<string, { en: string; zh: string }> = {
  stripe: { en: 'Card', zh: '银行卡' },
  paypal: { en: 'PayPal', zh: 'PayPal' },
  lightning: { en: 'Lightning', zh: '闪电网络' },
  opennode: { en: 'Bitcoin', zh: '比特币' },
};

export function paymentMarkLabels(methods: readonly string[], zh: boolean): string[] {
  const labels: string[] = [];
  for (const method of methods) {
    const label = RAIL_LABELS[method];
    if (label && !labels.includes(zh ? label.zh : label.en)) {
      labels.push(zh ? label.zh : label.en);
    }
  }
  return labels;
}

/**
 * One expectation line for a shippable product, or null when there is
 * nothing honest to promise (service/digital: no parcel, no line).
 * `freeOverCents` is the config-derived threshold every zone shares
 * (freeShippingThreshold); null = thresholds differ by destination, so no
 * amount is promised here and checkout stays the source of truth.
 * Timing repeats the shipping drawer's own wording on the same page —
 * one caliber per page, never a second set of numbers.
 */
export function buyBoxExpectation(input: {
  shippable: boolean;
  freeOverCents: number | null;
  currency: string;
  zh: boolean;
}): string | null {
  if (!input.shippable) return null;
  const parts: string[] = [];
  if (input.freeOverCents !== null && input.freeOverCents > 0) {
    const amount = formatMoney(input.freeOverCents, input.currency);
    parts.push(
      input.zh
        ? `满 ${amount} 免标准运费`
        : `Free standard shipping on orders ${amount}+`,
    );
  } else {
    parts.push(input.zh ? '运费在结账时计算' : 'Shipping calculated at checkout');
  }
  parts.push(
    input.zh
      ? '处理 2–5 个工作日，在途预计 10–20 个工作日'
      : 'Prepared in 2–5 business days, 10–20 in transit',
  );
  return parts.join(' · ');
}

/**
 * The SKU to print beside the price: only when every option row agrees on
 * one value. Differing per-variant SKUs would make a single printed code
 * wrong for most selections, so they print nothing (support still has the
 * product name and slug).
 */
export function displaySku(skus: readonly (string | null | undefined)[]): string | null {
  const distinct = [...new Set(skus.map((s) => s?.trim()).filter(Boolean))];
  return distinct.length === 1 ? distinct[0]! : null;
}
