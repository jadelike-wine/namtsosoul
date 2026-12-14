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
   * The row being edited, if any. A content field the request does NOT submit
   * (a stale page, or a caller that predates the field) keeps its stored value;
   * a field submitted — even as an empty string — is cleared. The admin form
   * always submits every textarea, so normal edits behave exactly as before.
   * The specs editor is the exception: its rows are removable, so the form
   * marks its presence with a `specs_editor` field and specs are replaced only
   * when that marker is submitted.
   */
  existing?: {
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
}

/** Limits for the per-product content fields the product page renders. */
export const SHORT_DESCRIPTION_MAX = 300;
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
 * Parse the stored specs JSON. Reads are TOLERANT — a hand-edited or
 * half-migrated value must degrade to "no specs", never crash the product
 * page. Entries that are not name/value strings or have no usable name are
 * dropped; everything else renders.
 */
export function parseSpecsJson(raw: string | null | undefined): ProductSpec[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const specs: ProductSpec[] = [];
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) continue;
      const { name, value } = entry as Record<string, unknown>;
      if (typeof name !== 'string' || !name.trim()) continue;
      specs.push({ name, value: typeof value === 'string' ? value : '' });
    }
    return specs;
  } catch {
    return [];
  }
}

/**
 * Parse the specs editor's positionally-aligned arrays. Every row submits one
 * `spec_name` and one `spec_value`, so index i pairs across the two. A row
 * that is blank on BOTH sides is skipped — that is the no-JavaScript way to
 * delete (clear the fields); a row blank on ONE side is a typo, and is
 * reported rather than silently half-saved.
 */
export function parseSpecsForm(
  form: FormData,
): { specs: ProductSpec[]; specs_json: string | null } | { error: string } {
  const names = form.getAll('spec_name').map((v) => String(v));
  const values = form.getAll('spec_value').map((v) => String(v));
  if (names.length !== values.length) {
    return { error: 'The spec rows are inconsistent — reload the page and try again.' };
  }
  const specs: ProductSpec[] = [];
  for (let i = 0; i < names.length; i++) {
    const name = names[i].trim();
    const value = values[i].trim();
    if (!name && !value) continue;
    if (!name) return { error: 'Spec name is required.' };
    if (!value) return { error: 'Spec value is required.' };
    if (name.length > SPEC_NAME_MAX) return { error: 'Spec names must be 60 characters or fewer.' };
    if (value.length > SPEC_VALUE_MAX) return { error: 'Spec values must be 300 characters or fewer.' };
    specs.push({ name, value });
  }
  if (specs.length > SPECS_MAX) return { error: 'Use 20 specs or fewer.' };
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
  // A field the request never submitted keeps its stored value — only a field
  // that was actually submitted (even empty) writes, so a caller that predates
  // a field cannot wipe content it never saw.
  const short_description = form.has('short_description')
    ? String(form.get('short_description') ?? '').trim()
    : (existing?.short_description ?? '');
  if (short_description.length > SHORT_DESCRIPTION_MAX) {
    return { error: 'Short description must be 300 characters or fewer.' };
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
  // JavaScript send NO spec fields at all, and without the marker that would
  // be indistinguishable from an old caller that never had the editor (which
  // must keep its stored specs instead of clearing them).
  if (form.has('specs_editor')) {
    const parsedSpecs = parseSpecsForm(form);
    if ('error' in parsedSpecs) return parsedSpecs;
    specs_json = parsedSpecs.specs_json;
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
