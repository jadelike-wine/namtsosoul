import type { D1Database } from '@cloudflare/workers-types';

/** Store-wide WHY KAILASH ORIGIN content. One bounded JSON document is edited
 * atomically in settings and shared by every product page. */
export const BRAND_VALUES_KEY = 'product_assurance';
export const BRAND_VALUES_SCHEMA_VERSION = 2;
export const BRAND_VALUE_SLOTS = 4;

export const BRAND_VALUE_ICONS = [
  'sacred-heritage',
  'handcrafted-soul',
  'honest-materials',
  'timeless-meaning',
] as const;
export type BrandValueIcon = (typeof BRAND_VALUE_ICONS)[number];

export const BRAND_VALUES_LIMITS = {
  eyebrow: 80,
  title: 80,
  itemTitle: 80,
  itemBody: 240,
  json: 16 * 1024,
} as const;

export interface BrandValueItem {
  icon: string;
  title: string;
  body: string;
}

export interface BrandValuesDocument {
  schema: number;
  enabled: boolean;
  eyebrow: string;
  title: string;
  items: BrandValueItem[];
}

export type ParsedBrandValues =
  | { status: 'valid'; config: BrandValuesDocument }
  | { status: 'invalid'; error: string };

export interface BrandValuesValidationError {
  scope: 'document' | 'item';
  index?: number;
  field?: 'enabled' | 'eyebrow' | 'title' | 'icon' | 'body';
  message: string;
}

export const DEFAULT_BRAND_VALUES: BrandValuesDocument = {
  schema: BRAND_VALUES_SCHEMA_VERSION,
  enabled: true,
  eyebrow: 'ROOTED IN TRADITION · MADE WITH MEANING',
  title: 'WHY KAILASH ORIGIN',
  items: [
    { icon: 'sacred-heritage', title: '01 — SACRED HERITAGE', body: 'Inspired by the spiritual traditions and enduring wisdom of Tibet.' },
    { icon: 'handcrafted-soul', title: '02 — HANDCRAFTED SOUL', body: 'Celebrating the patience, care and individuality of traditional craftsmanship.' },
    { icon: 'honest-materials', title: '03 — HONEST MATERIALS', body: 'Thoughtfully chosen materials, textures and details with character.' },
    { icon: 'timeless-meaning', title: '04 — TIMELESS MEANING', body: 'More than adornment — a personal reminder of intention, balance and connection.' },
  ],
};

export function blankBrandValues(): BrandValuesDocument {
  return {
    ...DEFAULT_BRAND_VALUES,
    items: DEFAULT_BRAND_VALUES.items.map((item) => ({ ...item })),
  };
}

export function isBrandValueIcon(value: unknown): value is BrandValueIcon {
  return typeof value === 'string' && (BRAND_VALUE_ICONS as readonly string[]).includes(value);
}

export function validateBrandValues(doc: BrandValuesDocument): BrandValuesValidationError[] {
  const errors: BrandValuesValidationError[] = [];
  if (typeof doc.enabled !== 'boolean') errors.push({ scope: 'document', field: 'enabled', message: 'Enabled must be true or false.' });
  for (const [field, value, limit] of [
    ['eyebrow', doc.eyebrow, BRAND_VALUES_LIMITS.eyebrow],
    ['title', doc.title, BRAND_VALUES_LIMITS.title],
  ] as const) {
    if (typeof value !== 'string' || value.length > limit) {
      errors.push({ scope: 'document', field, message: `${field === 'eyebrow' ? 'Eyebrow' : 'Title'} must be ${limit} characters or fewer.` });
    }
  }
  if (!Array.isArray(doc.items) || doc.items.length !== BRAND_VALUE_SLOTS) {
    errors.push({ scope: 'document', message: `Exactly ${BRAND_VALUE_SLOTS} brand value items are required.` });
    return errors;
  }
  doc.items.forEach((item, index) => {
    if (!item || typeof item !== 'object') {
      errors.push({ scope: 'item', index, message: 'Malformed brand value item.' });
      return;
    }
    if (!isBrandValueIcon(item.icon)) errors.push({ scope: 'item', index, field: 'icon', message: 'Choose a valid brand value icon.' });
    if (!item.title.trim()) errors.push({ scope: 'item', index, field: 'title', message: 'Brand value title is required.' });
    if (!item.body.trim()) errors.push({ scope: 'item', index, field: 'body', message: 'Brand value description is required.' });
    if (item.title.length > BRAND_VALUES_LIMITS.itemTitle) errors.push({ scope: 'item', index, field: 'title', message: `Brand value title must be ${BRAND_VALUES_LIMITS.itemTitle} characters or fewer.` });
    if (item.body.length > BRAND_VALUES_LIMITS.itemBody) errors.push({ scope: 'item', index, field: 'body', message: `Brand value description must be ${BRAND_VALUES_LIMITS.itemBody} characters or fewer.` });
  });
  return errors;
}

export function parseBrandValues(raw: string | null | undefined): ParsedBrandValues {
  if (raw == null || raw === '') return { status: 'valid', config: blankBrandValues() };
  if (new TextEncoder().encode(raw).length > BRAND_VALUES_LIMITS.json) return { status: 'invalid', error: 'The stored brand values configuration is too large.' };
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { status: 'invalid', error: 'The stored brand values configuration is not valid JSON.' }; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { status: 'invalid', error: 'The stored brand values configuration is malformed.' };
  const input = value as Partial<BrandValuesDocument>;
  if (input.schema !== BRAND_VALUES_SCHEMA_VERSION) return { status: 'invalid', error: `Unsupported brand values schema version ${String(input.schema)}.` };
  const items = Array.isArray(input.items) ? input.items.map((item) => ({
    icon: typeof item?.icon === 'string' ? item.icon : '',
    title: typeof item?.title === 'string' ? item.title : '',
    body: typeof item?.body === 'string' ? item.body : '',
  })) : [];
  const config: BrandValuesDocument = {
    schema: BRAND_VALUES_SCHEMA_VERSION,
    enabled: input.enabled === true,
    eyebrow: typeof input.eyebrow === 'string' ? input.eyebrow : '',
    title: typeof input.title === 'string' ? input.title : '',
    items,
  };
  const errors = validateBrandValues(config);
  return errors.length ? { status: 'invalid', error: errors[0]!.message } : { status: 'valid', config };
}

export function serializeBrandValues(doc: BrandValuesDocument): string {
  return JSON.stringify({ ...doc, schema: BRAND_VALUES_SCHEMA_VERSION });
}

export function readBrandValuesForm(get: (name: string) => string | null) {
  const value = (name: string) => get(name) ?? '';
  const document: BrandValuesDocument = {
    schema: BRAND_VALUES_SCHEMA_VERSION,
    enabled: get('enabled') != null,
    eyebrow: value('eyebrow').trim(),
    title: value('title').trim(),
    items: Array.from({ length: BRAND_VALUE_SLOTS }, (_, index) => ({
      icon: value(`item${index}_icon`).trim(),
      title: value(`item${index}_title`).trim(),
      body: value(`item${index}_body`).trim(),
    })),
  };
  return { document, errors: validateBrandValues(document) };
}

export async function saveBrandValues(db: D1Database, doc: BrandValuesDocument): Promise<void> {
  const errors = validateBrandValues(doc);
  if (errors.length) throw new Error(errors[0]!.message);
  const value = serializeBrandValues(doc);
  if (new TextEncoder().encode(value).length > BRAND_VALUES_LIMITS.json) throw new Error('The brand values configuration is too large.');
  await db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`).bind(BRAND_VALUES_KEY, value).run();
}
