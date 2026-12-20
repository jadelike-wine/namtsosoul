import type { ParsedBrandValues } from '../settings/brandValues';
import { isBrandValueIcon } from '../settings/brandValues';
import type { BrandValuesModel } from './models';

export function buildBrandValues(parsed: ParsedBrandValues | null | undefined): BrandValuesModel | null {
  if (!parsed || parsed.status !== 'valid' || !parsed.config.enabled) return null;
  const items = parsed.config.items
    .filter((item) => isBrandValueIcon(item.icon) && item.title.trim() && item.body.trim())
    .map((item) => ({ icon: item.icon as BrandValuesModel['items'][number]['icon'], title: item.title.trim(), body: item.body.trim() }));
  return items.length === 4
    ? { eyebrow: parsed.config.eyebrow.trim(), title: parsed.config.title.trim(), items }
    : null;
}
