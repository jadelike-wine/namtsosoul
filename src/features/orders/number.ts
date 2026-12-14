import { publicIdToken } from '../ids/publicId.ts';

/**
 * Customer-facing order reference: the token portion of the order's `ord_`
 * public ID. Every order has one, so there is no row-id/calculated-number
 * fallback.
 */
export function orderReference(publicId: string | null): string {
  return publicIdToken(publicId ?? '', 'order') ?? '';
}
