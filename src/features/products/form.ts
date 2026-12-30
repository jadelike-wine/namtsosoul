import type { ProductFields } from './db';
import { toMinorUnits } from '../../money';
import { toGrams, type WeightUnit } from '../shipping/weight';

export interface ProductFormOptions {
  /** Admin's display unit. Storage is always grams. */
  unit?: WeightUnit;
  /**
   * True when at least one enabled zone prices by weight with no flat fallback —
   * i.e. when a missing weight would make this product unsellable. The merchant is
   * told at the field rather than discovering it as lost checkouts.
   */
  requireWeight?: boolean;
  /**
   * Existing content for partial updates. Omitted fields remain unchanged;
   * submitted empty fields clear their values. The specs editor uses a marker
   * because removing every row submits no spec fields.
   */
  existing?: {
    name_zh?: string | null;
    short_description: string | null;
    tags: string | null;
    specs_json: string | null;
    design_story: string | null;
  } | null;
}

/**
 * One name/value spec row (the "Specs" disclosure). Products differ in which
 * specs apply and how many there are, so the set is stored as a whole instead
 * of one column per field.
 */
export interface ProductSpec {
  name: string;
  value: string;
  name_zh?: string;
  value_zh?: string;
}

/** Limits for the per-product content fields the product page renders. */
export const SHORT_DESCRIPTION_MAX = 350;
export const TAGS_MAX = 24;
export const TAG_MAX = 60;
export const SPECS_MAX = 20;
export const SPEC_NAME_MAX = 60;
export const SPEC_VALUE_MAX = 300;

/**
 * Parse the material-tags textarea (one tag per line) into the stored
 * comma-separated form. Commas split too, so a merchant pasting a Shopify tag
 * list gets the same chips as one typed line by line — and a tag can never
 * carry an ambiguous embedded comma, because the stored format is the Shopify
 * comma-separated one. Blank pieces collapse, whitespace is normalized, and a
 * repeated tag (case-insensitively) keeps only its first spelling.
 */
export function parseMaterialTags(input: string): { tags: string[] } | { error: string } {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const piece of input.split(/[\n,]+/)) {
    const tag = piece.trim().replace(/\s+/g, ' ');
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    if (tag.length > TAG_MAX) return { error: 'Each tag must be 60 characters or fewer.' };
    seen.add(key);
    tags.push(tag);
  }
  if (tags.length > TAGS_MAX) return { error: 'Use 24 material tags or fewer.' };
  return { tags };
}

/** The stored comma-separated tag column → the storefront's tag list. */
export function materialTagList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * Curation markers, not material copy: products tagged with these lead the
 * home SELECTION pool / count as new arrivals. They must never render as
 * material chips — a zh page would show raw English `featured`. Shared by
 * the home selection reason and every display surface so the set cannot
 * drift between them.
 */
export const NON_MATERIAL_TAGS = new Set([
  'featured', 'selection', '精选', 'new', '新品', 'new arrival', 'new arrivals',
  // Type markers (captain's call, 2026-12-30): service/digital products are
  // distinguished by tag, Shopify-style — see isServiceProduct.
  'service', 'digital',
]);

/**
 * Display version of materialTagList with curation markers filtered out.
 * materialTagList itself stays unfiltered: home selection detection reads
 * the markers through it.
 */
export function displayMaterialTags(raw: string | null | undefined): string[] {
  return materialTagList(raw).filter((tag) => !NON_MATERIAL_TAGS.has(tag.toLowerCase()));
}

/**
 * Parse the stored specs JSON. Reads are TOLERANT — a hand-edited or
 * half-migrated value must degrade to "no specs", never crash the product
 * page. Entries without a usable name and value are dropped.
 */
export function parseSpecsJson(raw: string | null | undefined): ProductSpec[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const specs: ProductSpec[] = [];
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) continue;
      const { name, value, name_zh, value_zh } = entry as Record<string, unknown>;
      if (typeof name !== 'string' || !name.trim() || typeof value !== 'string' || !value.trim()) continue;
      specs.push({ name, value, ...(typeof name_zh === 'string' && name_zh.trim() ? { name_zh } : {}), ...(typeof value_zh === 'string' && value_zh.trim() ? { value_zh } : {}) });
    }
    return specs;
  } catch {
    return [];
  }
}

/** Use authored translations when available, keeping untranslated rows readable. */
export function localizedSpecs(specs: ProductSpec[], locale: 'en' | 'zh-CN'): ProductSpec[] {
  return specs.map((spec) => locale === 'zh-CN'
    ? { name: spec.name_zh?.trim() || spec.name, value: spec.value_zh?.trim() || spec.value }
    : { name: spec.name, value: spec.value });
}

/**
 * Parse the specs editor's positionally-aligned arrays. Every row submits one
 * `spec_name` and one `spec_value`, so index i pairs across the two. A row
 * with an empty value is skipped, including unfilled template fields. A value
 * without a name is reported rather than silently discarded.
 */
export function parseSpecsForm(
  form: FormData,
): { specs: ProductSpec[]; specs_json: string | null } | { error: string } {
  const names = form.getAll('spec_name').map((v) => String(v));
  const values = form.getAll('spec_value').map((v) => String(v));
  const zhNames = form.getAll('spec_name_zh').map(String);
  const zhValues = form.getAll('spec_value_zh').map(String);
  if ((zhNames.length || zhValues.length) && (zhNames.length !== names.length || zhValues.length !== names.length)) return { error: 'The spec rows are inconsistent — reload the page and try again.' };
  if (names.length !== values.length) {
    return { error: 'The spec rows are inconsistent — reload the page and try again.' };
  }
  const specs: ProductSpec[] = [];
  for (let i = 0; i < names.length; i++) {
    const name = names[i].trim();
    const value = values[i].trim();
    if (!value) continue;
    if (!name) return { error: 'Spec name is required.' };
    if (name.length > SPEC_NAME_MAX) return { error: 'Spec names must be 60 characters or fewer.' };
    if (value.length > SPEC_VALUE_MAX) return { error: 'Spec values must be 300 characters or fewer.' };
    const name_zh = zhNames[i]?.trim() ?? '';
    const value_zh = zhValues[i]?.trim() ?? '';
    if (name_zh.length > SPEC_NAME_MAX || value_zh.length > SPEC_VALUE_MAX) return { error: 'Spec translation is too long.' };
    specs.push({ name, value, ...(name_zh ? { name_zh } : {}), ...(value_zh ? { value_zh } : {}) });
  }
  if (specs.length > SPECS_MAX) return { error: 'Use 20 specs or fewer.' };
  if (form.has('specs_requirements')) {
    const names = new Set(specs.map((spec) => spec.name.toLowerCase()));
    for (const required of ['item type', 'material', 'the package includes']) {
      if (!names.has(required)) return { error: `Spec ${required} is required.` };
    }
  }
  return { specs, specs_json: specs.length > 0 ? JSON.stringify(specs) : null };
}

/**
 * Parse + validate the scalar product form fields. Prices arrive in major units
 * (e.g. dollars) and are stored as integer minor units, scaled by the product's
 * currency (×100 for USD, ×1 for JPY). Weight arrives in the store's display unit
 * and is stored as integer grams. Image uploads are handled by the endpoints, not
 * here. Returns either the clean fields or a user-facing error.
 */
export function parseProductForm(
  form: FormData,
  options: ProductFormOptions = {},
): { data: ProductFields } | { error: string } {
  const { unit = 'g', requireWeight = false, existing = null } = options;

  const name = String(form.get('name') ?? '').trim();
  if (!name) return { error: 'Name is required.' };
  const name_zh = form.has('name_zh') ? String(form.get('name_zh') ?? '').trim() || null : existing?.name_zh ?? null;

  const price = Number(String(form.get('price') ?? '').trim());
  if (!Number.isFinite(price) || price < 0) {
    return { error: 'Price must be a non-negative number.' };
  }

  const stock = Number(String(form.get('stock') ?? '0').trim());
  if (!Number.isInteger(stock) || stock < 0) {
    return { error: 'Stock must be a non-negative whole number.' };
  }

  const currency = String(form.get('currency') ?? 'usd').trim().toLowerCase() || 'usd';
  // Scale by the chosen currency's minor units (so 1000 JPY stores as 1000, not 100000).
  const price_cents = toMinorUnits(price, currency);
  const description = String(form.get('description') ?? '').trim() || null;
  // Short intro shown under the price; plain text, so it renders verbatim.
  // Omitted fields retain their values; submitted empty fields clear them.
  const short_description = form.has('short_description')
    ? String(form.get('short_description') ?? '').trim()
    : (existing?.short_description ?? '');
  if (short_description.length > SHORT_DESCRIPTION_MAX) {
    return { error: `Short description must be ${SHORT_DESCRIPTION_MAX} characters or fewer.` };
  }
  const short_description_final = short_description || null;
  let tags: string | null;
  if (form.has('tags')) {
    const parsedTags = parseMaterialTags(String(form.get('tags') ?? ''));
    if ('error' in parsedTags) return parsedTags;
    tags = parsedTags.tags.length > 0 ? parsedTags.tags.join(', ') : null;
  } else {
    tags = existing?.tags ?? null;
  }
  let specs_json: string | null;
  // The specs editor submits a `specs_editor` marker: rows removed with
  // JavaScript send no spec fields at all; the marker distinguishes an
  // intentional clear from a partial update that omits the editor.
  if (form.has('specs_editor')) {
    const parsedSpecs = parseSpecsForm(form);
    if ('error' in parsedSpecs) return parsedSpecs;
    specs_json = parsedSpecs.specs_json;
    // Older clients do not submit translation fields; retain translations for
    // unchanged rows instead of erasing them during an unrelated edit.
    if (!form.has('spec_name_zh') && !form.has('spec_value_zh') && existing?.specs_json) {
      const previous = parseSpecsJson(existing.specs_json);
      const merged = parsedSpecs.specs.map((spec) => previous.find((old) => old.name === spec.name && old.value === spec.value) ?? spec);
      specs_json = merged.length ? JSON.stringify(merged) : null;
    }
  } else {
    specs_json = existing?.specs_json ?? null;
  }
  const design_story = form.has('design_story')
    ? String(form.get('design_story') ?? '').trim() || null
    : existing?.design_story ?? null;
  // Unchecked checkboxes submit nothing, so absence means inactive.
  const active = form.get('active') != null ? 1 : 0;
  const requires_shipping = form.get('requires_shipping') != null ? 1 : 0;

  const parsedWeight = toGrams(String(form.get('weight') ?? ''), unit);
  let weight_grams: number | null = null;
  if (parsedWeight.status === 'ok') {
    weight_grams = parsedWeight.grams;
  } else if (parsedWeight.status === 'error') {
    return { error: weightFieldError(parsedWeight.reason, unit) };
  } else if (requireWeight && requires_shipping === 1 && active === 1) {
    return {
      error:
        'This product needs a shipping weight: every shipping zone prices by weight, ' +
        'so without one it cannot be purchased.',
    };
  }

  return {
    data: {
      name,
      name_zh,
      description,
      short_description: short_description_final,
      tags,
      specs_json,
      design_story,
      price_cents,
      currency,
      stock,
      active,
      weight_grams,
      requires_shipping,
    },
  };
}

function weightFieldError(
  reason: 'not_number' | 'negative' | 'precision' | 'over_limit',
  unit: WeightUnit,
): string {
  switch (reason) {
    case 'negative':
      return 'Weight cannot be negative.';
    case 'precision':
      return `Weight has too many decimal places for ${unit}.`;
    case 'over_limit':
      return 'Weight is too heavy for parcel shipping.';
    default:
      return 'Weight must be a number.';
  }
}
