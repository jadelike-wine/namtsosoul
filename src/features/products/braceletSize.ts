/** Bracelet sizes are ordinary stock-tracked variants with an explicit kind. */
export const BRACELET_SIZE_LABELS = [
  'XS 6-7 in', 'S 7-8 in', 'M 8-9 in', 'L 9-10 in', 'XL 10-11 in', 'Customize',
] as const;

export function isBraceletCategory(category: { name: string; slug: string }): boolean {
  return /手链|手串|bracelets?/i.test(`${category.name} ${category.slug}`);
}

export function isCustomSizeVariant(variant: { size_kind?: number } | null): boolean {
  return variant?.size_kind === 2;
}

/** Canonical bounded buyer input, safe to use in cart keys and order names. */
export function parseCustomSize(value: unknown, unit: unknown): string | null {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(raw)) return null;
  if (unit !== 'cm' && unit !== 'in') return null;
  const n = Number(raw);
  const cm = unit === 'in' ? n * 2.54 : n;
  if (cm < 1 || cm > 100) return null;
  return `${n}${unit}`;
}

export function parseEncodedSize(value: string): string | null {
  const match = /^(\d{1,3}(?:\.\d{1,2})?)(cm|in)$/.exec(value);
  return match ? parseCustomSize(match[1], match[2]) : null;
}

/**
 * A custom measurement as a page submits it: either the encoded form
 * ("16.5cm") where a step re-sends a value it already validated, or an amount
 * plus an explicit unit from the size field. Null means "no usable size" —
 * callers decide whether that is allowed (it is only for non-custom variants).
 */
export function parseCustomSizeField(value: unknown, unit: unknown): string | null {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return null;
  return parseEncodedSize(raw) ?? parseCustomSize(raw, unit);
}

/** Converts editable labels like "S 7-8 in" for the unit toggle. */
export function sizeLabels(label: string): { inch: string; cm: string } | null {
  const match = /^(.*?)\s*(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*(?:in|inch|inches)$/i.exec(label.trim());
  if (!match) return null;
  const a = Number(match[2]);
  const b = Number(match[3]);
  if (!(a > 0 && b > a && b <= 40)) return null;
  const prefix = match[1].trim();
  const display = (n: number) => String(Math.round(n * 10) / 10);
  return { inch: `${prefix} ${a}-${b} in`.trim(), cm: `${prefix} ${display(a * 2.54)}-${display(b * 2.54)} cm`.trim() };
}

/** One range per line, with an optional custom:label entry. */
export function parseSizeTemplate(raw: string): { label: string; sizeKind: number }[] | null {
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length || lines.length > 20) return null;
  const options: { label: string; sizeKind: number }[] = [];
  for (const line of lines) {
    const custom = /^custom\s*:\s*(.+)$/i.exec(line);
    const label = custom ? custom[1].trim() : line;
    if (!label || label.length > 60 || (!custom && !sizeLabels(label))) return null;
    options.push({ label, sizeKind: custom ? 2 : 1 });
  }
  if (options.filter((option) => option.sizeKind === 2).length > 1 || new Set(options.map((option) => option.label.toLowerCase())).size !== options.length) return null;
  return options;
}
