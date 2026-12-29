import type { Product } from '../products/db';
import type { VariantSummary } from '../products/styles';
import { isServiceProduct } from './addonServices';

/**
 * Pick the related rail from ordered candidates (semantic neighbours first,
 * then same-category newest). Same eligibility rule as the home sections:
 * service products and sold-out items never take a slot — the rail backfills
 * from deeper candidates and may come back short rather than pad with
 * ineligible products. The source product itself and duplicate ids (a stale
 * stored neighbour list can contain both) are dropped. `summaries` carries
 * the same purchasability rule the cards render (`inStock`), so filtering
 * and display can never disagree.
 */
export function selectRelated(
  candidates: readonly Product[],
  sourceId: number,
  summaries: ReadonlyMap<number, VariantSummary>,
  target: number,
): Product[] {
  const seen = new Set<number>([sourceId]);
  const picked: Product[] = [];
  for (const product of candidates) {
    if (picked.length >= target) break;
    if (seen.has(product.id)) continue;
    seen.add(product.id);
    if (isServiceProduct(product)) continue;
    if (!(summaries.get(product.id)?.in_stock ?? product.stock > 0)) continue;
    picked.push(product);
  }
  return picked;
}
