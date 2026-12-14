import type { D1Database } from '@cloudflare/workers-types';

/**
 * Store-wide product-page reassurance: the runtime document behind the
 * "what to expect" cards and the FAQ on the default theme's product page.
 *
 * Same storage decision as the product story: ONE versioned JSON document in
 * `settings`, read whole every time. The content is small, bounded, shared by
 * every product page, and always replaced atomically — a table, a join, or a
 * partial-write window buys nothing here. The middleware already loads every
 * setting row, so the storefront pays no extra query.
 *
 * Deliberately NOT product-specific: per-product facts belong in the product's
 * own specs / description / design story. This document holds only what the
 * merchant has chosen to say identically on every product page.
 */

export const PRODUCT_ASSURANCE_KEY = 'product_assurance';

/** Bump if the shape ever changes incompatibly. Reads reject unknown versions
 *  rather than guessing, so a rollback hides the sections instead of rendering
 *  them half-interpreted. */
export const PRODUCT_ASSURANCE_SCHEMA_VERSION = 1;

/** Fixed slots, not a page builder: four trust cards and eight questions is the
 *  whole feature. Empty slots are skipped at render and are the no-JS delete
 *  path (clear the row, save). */
export const TRUST_SLOTS = 4;
export const FAQ_SLOTS = 8;

/** Only these icon keys may be stored. The admin form cannot submit markup, and
 *  the template maps each key to a local inline SVG — never merchant HTML. */
export const TRUST_ICONS = ['shipping', 'packaging', 'service', 'care', 'general'] as const;
export type TrustIcon = (typeof TRUST_ICONS)[number];

/** The icon used by an untouched slot. It is decorative; it never asserts that
 *  a service exists. Only the merchant's own title/description do that. */
export const DEFAULT_TRUST_ICON: TrustIcon = 'general';

export const PRODUCT_ASSURANCE_LIMITS = {
  sectionTitle: 80,
  trustTitle: 80,
  trustBody: 500,
  faqQuestion: 200,
  faqAnswer: 2000,
  /** Whole-document cap, checked before parsing on every request. Comfortably
   *  above the per-field maxima summed (≈21k characters) so no valid document
   *  is rejected, and low enough that a hand-edited row cannot bloat every
   *  product render. */
  json: 48 * 1024,
} as const;

export function isTrustIcon(value: unknown): value is TrustIcon {
  return typeof value === 'string' && (TRUST_ICONS as readonly string[]).includes(value);
}

/** One trust card. `body` is intentionally optional: a title-only card is a
 *  legitimate short assurance, and filler copy is exactly what this feature must
 *  not invent. `icon` is stored as a string because this shape is also the
 *  untrusted read/form shape until `validateProductAssurance` has seen it. */
export interface TrustItem {
  icon: string;
  title: string;
  body: string;
}

export interface FaqItem {
  question: string;
  answer: string;
}

export interface ProductAssuranceDocument {
  schema: number;
  /** Independent switches: either section can stand alone. */
  trustEnabled: boolean;
  trustTitle: string;
  /** Always TRUST_SLOTS entries; blank ones are skipped. */
  trustItems: TrustItem[];
  faqEnabled: boolean;
  faqTitle: string;
  /** Always FAQ_SLOTS entries; blank ones are skipped. */
  faqItems: FaqItem[];
}

export type ParsedProductAssurance =
  | { status: 'absent' }
  | { status: 'valid'; config: ProductAssuranceDocument }
  | { status: 'invalid'; error: string };

export interface ProductAssuranceValidationError {
  scope: 'document' | 'trust' | 'faq';
  /** Slot index within the section, for trust/faq errors. */
  index?: number;
  field?: 'document' | 'title' | 'icon' | 'body' | 'question' | 'answer';
  message: string;
}

export function blankTrustItem(): TrustItem {
  return { icon: DEFAULT_TRUST_ICON, title: '', body: '' };
}

export function blankFaqItem(): FaqItem {
  return { question: '', answer: '' };
}

export function blankProductAssurance(): ProductAssuranceDocument {
  return {
    schema: PRODUCT_ASSURANCE_SCHEMA_VERSION,
    // Both sections start OFF: no invented delivery, returns, or care claims.
    trustEnabled: false,
    trustTitle: '',
    trustItems: Array.from({ length: TRUST_SLOTS }, blankTrustItem),
    faqEnabled: false,
    faqTitle: '',
    faqItems: Array.from({ length: FAQ_SLOTS }, blankFaqItem),
  };
}

/** True when the row carries anything a shopper could see. An icon alone is
 *  NOT content: it must never produce an empty card. */
export function trustItemHasContent(item: TrustItem): boolean {
  return Boolean(item.title.trim() || item.body.trim());
}

/** A trust card renders only with a real title and a known icon. */
export function trustItemRenders(item: TrustItem): boolean {
  return Boolean(item.title.trim()) && isTrustIcon(item.icon);
}

export function faqItemHasContent(item: FaqItem): boolean {
  return Boolean(item.question.trim() || item.answer.trim());
}

export function faqItemRenders(item: FaqItem): boolean {
  return Boolean(item.question.trim() && item.answer.trim());
}

/**
 * Validation shared by the save path and the read path, so a hand-edited row
 * cannot reach a shopper through a check the editor never ran.
 *
 * Half-filled rows are errors, not silently dropped content: a merchant who
 * typed a question must be told that its answer is missing, not discover later
 * that the row vanished.
 */
export function validateProductAssurance(
  doc: ProductAssuranceDocument,
): ProductAssuranceValidationError[] {
  const errors: ProductAssuranceValidationError[] = [];
  if (typeof doc.trustEnabled !== 'boolean' || typeof doc.faqEnabled !== 'boolean') {
    errors.push({ scope: 'document', field: 'document', message: 'Enabled must be true or false.' });
  }
  if (typeof doc.trustTitle !== 'string' || typeof doc.faqTitle !== 'string') {
    errors.push({ scope: 'document', field: 'document', message: 'Section titles must be text.' });
    return errors;
  }
  for (const [field, value, cap, label] of [
    ['trustTitle', doc.trustTitle, PRODUCT_ASSURANCE_LIMITS.sectionTitle, 'Trust section title'],
    ['faqTitle', doc.faqTitle, PRODUCT_ASSURANCE_LIMITS.sectionTitle, 'FAQ section title'],
  ] as const) {
    if (value.length > cap) {
      errors.push({
        scope: field === 'trustTitle' ? 'trust' : 'faq',
        field: 'title',
        message: `${label} must be ${cap} characters or fewer.`,
      });
    }
  }

  if (!Array.isArray(doc.trustItems)) {
    errors.push({ scope: 'trust', field: 'document', message: 'Trust items must be a list.' });
  } else if (doc.trustItems.length > TRUST_SLOTS) {
    errors.push({
      scope: 'document',
      field: 'document',
      message: `At most ${TRUST_SLOTS} trust items are supported.`,
    });
  } else {
    doc.trustItems.forEach((item, index) => {
      if (!item || typeof item !== 'object') {
        errors.push({ scope: 'trust', index, field: 'document', message: 'Malformed trust item.' });
        return;
      }
      const title = String(item.title ?? '');
      const body = String(item.body ?? '');
      const icon = String(item.icon ?? '');
      if (!trustItemHasContent({ icon, title, body })) return;
      if (!title.trim()) {
        errors.push({
          scope: 'trust',
          index,
          field: 'title',
          message: 'Add a title to this trust item, or clear the whole row.',
        });
      }
      if (!isTrustIcon(icon)) {
        errors.push({
          scope: 'trust',
          index,
          field: 'icon',
          message: 'Choose an icon from the list.',
        });
      }
      if (title.length > PRODUCT_ASSURANCE_LIMITS.trustTitle) {
        errors.push({
          scope: 'trust',
          index,
          field: 'title',
          message: `Trust item title must be ${PRODUCT_ASSURANCE_LIMITS.trustTitle} characters or fewer.`,
        });
      }
      if (body.length > PRODUCT_ASSURANCE_LIMITS.trustBody) {
        errors.push({
          scope: 'trust',
          index,
          field: 'body',
          message: `Trust item description must be ${PRODUCT_ASSURANCE_LIMITS.trustBody} characters or fewer.`,
        });
      }
    });
  }

  if (!Array.isArray(doc.faqItems)) {
    errors.push({ scope: 'faq', field: 'document', message: 'FAQ items must be a list.' });
  } else if (doc.faqItems.length > FAQ_SLOTS) {
    errors.push({
      scope: 'document',
      field: 'document',
      message: `At most ${FAQ_SLOTS} FAQ items are supported.`,
    });
  } else {
    doc.faqItems.forEach((item, index) => {
      if (!item || typeof item !== 'object') {
        errors.push({ scope: 'faq', index, field: 'document', message: 'Malformed FAQ item.' });
        return;
      }
      const question = String(item.question ?? '');
      const answer = String(item.answer ?? '');
      if (!faqItemHasContent({ question, answer })) return;
      // Both or neither: a question with no answer is a half-built accordion.
      if (!question.trim()) {
        errors.push({
          scope: 'faq',
          index,
          field: 'question',
          message: 'Add a question to this answer, or clear the whole row.',
        });
      }
      if (!answer.trim()) {
        errors.push({
          scope: 'faq',
          index,
          field: 'answer',
          message: 'Add an answer to this question, or clear the whole row.',
        });
      }
      if (question.length > PRODUCT_ASSURANCE_LIMITS.faqQuestion) {
        errors.push({
          scope: 'faq',
          index,
          field: 'question',
          message: `FAQ question must be ${PRODUCT_ASSURANCE_LIMITS.faqQuestion} characters or fewer.`,
        });
      }
      if (answer.length > PRODUCT_ASSURANCE_LIMITS.faqAnswer) {
        errors.push({
          scope: 'faq',
          index,
          field: 'answer',
          message: `FAQ answer must be ${PRODUCT_ASSURANCE_LIMITS.faqAnswer} characters or fewer.`,
        });
      }
    });
  }

  return errors;
}

function normalizeTrustItem(value: unknown): TrustItem {
  const raw = (value ?? {}) as Record<string, unknown>;
  const str = (entry: unknown) => (typeof entry === 'string' ? entry : '');
  const title = str(raw.title);
  const body = str(raw.body);
  const icon = str(raw.icon);
  return {
    // An unknown icon on a blank row is harmless — it is never rendered, so
    // normalize it rather than failing the whole document over a dead slot.
    // On a row with content it is kept as-is so validation rejects it.
    icon: isTrustIcon(icon)
      ? icon
      : trustItemHasContent({ icon, title, body })
        ? icon
        : DEFAULT_TRUST_ICON,
    title,
    body,
  };
}

function normalizeFaqItem(value: unknown): FaqItem {
  const raw = (value ?? {}) as Record<string, unknown>;
  const str = (entry: unknown) => (typeof entry === 'string' ? entry : '');
  return { question: str(raw.question), answer: str(raw.answer) };
}

/**
 * Read the stored row. Never throws: absent, corrupt, and unsupported all
 * resolve to a state the storefront can safely ignore.
 */
export function parseProductAssurance(
  raw: string | null | undefined,
): ParsedProductAssurance {
  if (raw == null || raw === '') return { status: 'absent' };
  // The middleware reads this row on every document; refuse an unreasonably
  // large one rather than parsing it on every page load.
  if (new TextEncoder().encode(raw).length > PRODUCT_ASSURANCE_LIMITS.json) {
    return { status: 'invalid', error: 'The stored assurance configuration is too large.' };
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { status: 'invalid', error: 'The stored assurance configuration is not valid JSON.' };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { status: 'invalid', error: 'The stored assurance configuration is not an object.' };
  }

  const doc = value as Record<string, unknown>;
  if (doc.schema !== PRODUCT_ASSURANCE_SCHEMA_VERSION) {
    return {
      status: 'invalid',
      error: `Unsupported assurance schema version ${String(doc.schema)}.`,
    };
  }
  if (
    typeof doc.trustEnabled !== 'boolean' ||
    typeof doc.faqEnabled !== 'boolean' ||
    !Array.isArray(doc.trustItems) ||
    !Array.isArray(doc.faqItems)
  ) {
    return { status: 'invalid', error: 'The stored assurance configuration is malformed.' };
  }
  if (doc.trustItems.length > TRUST_SLOTS || doc.faqItems.length > FAQ_SLOTS) {
    return { status: 'invalid', error: 'The stored assurance configuration has too many items.' };
  }

  const normalized: ProductAssuranceDocument = {
    schema: PRODUCT_ASSURANCE_SCHEMA_VERSION,
    trustEnabled: doc.trustEnabled,
    trustTitle: typeof doc.trustTitle === 'string' ? doc.trustTitle : '',
    trustItems: [
      ...doc.trustItems.map(normalizeTrustItem),
      ...Array.from(
        { length: TRUST_SLOTS - Math.min(doc.trustItems.length, TRUST_SLOTS) },
        blankTrustItem,
      ),
    ],
    faqEnabled: doc.faqEnabled,
    faqTitle: typeof doc.faqTitle === 'string' ? doc.faqTitle : '',
    faqItems: [
      ...doc.faqItems.map(normalizeFaqItem),
      ...Array.from(
        { length: FAQ_SLOTS - Math.min(doc.faqItems.length, FAQ_SLOTS) },
        blankFaqItem,
      ),
    ],
  };

  const errors = validateProductAssurance(normalized);
  if (errors.length > 0) {
    return { status: 'invalid', error: errors[0]!.message };
  }
  return { status: 'valid', config: normalized };
}

export function serializeProductAssurance(doc: ProductAssuranceDocument): string {
  return JSON.stringify({ ...doc, schema: PRODUCT_ASSURANCE_SCHEMA_VERSION });
}

/** The fields the fixed-slot admin form posts, read back into the document. */
export interface ProductAssuranceFormResult {
  document: ProductAssuranceDocument;
  errors: ProductAssuranceValidationError[];
}

/**
 * Read the editor's fixed rows without a DOM. Kept in this module (rather than
 * in the .astro page) so the blank-row, half-filled-row, and ordering rules are
 * testable without a Worker runtime.
 *
 * `get` returns a trimmed-or-raw string; it is never used to truncate, so an
 * over-long value still reaches validation and is reported instead of silently
 * shortened.
 */
export function readProductAssuranceForm(
  get: (name: string) => string | null,
): ProductAssuranceFormResult {
  const value = (name: string) => get(name) ?? '';
  const checked = (name: string) => get(name) != null;

  const trustItems: TrustItem[] = Array.from({ length: TRUST_SLOTS }, (_, index) => ({
    icon: value(`trust${index}_icon`).trim() || DEFAULT_TRUST_ICON,
    title: value(`trust${index}_title`).trim(),
    body: value(`trust${index}_body`).trim(),
  }));
  const faqItems: FaqItem[] = Array.from({ length: FAQ_SLOTS }, (_, index) => ({
    question: value(`faq${index}_question`).trim(),
    answer: value(`faq${index}_answer`).trim(),
  }));

  const document: ProductAssuranceDocument = {
    schema: PRODUCT_ASSURANCE_SCHEMA_VERSION,
    trustEnabled: checked('trustEnabled'),
    trustTitle: value('trustTitle').trim(),
    trustItems,
    faqEnabled: checked('faqEnabled'),
    faqTitle: value('faqTitle').trim(),
    faqItems,
  };

  return { document, errors: validateProductAssurance(document) };
}

export type ProductAssuranceSaveResult =
  | { ok: true }
  | { ok: false; reason: 'too_large' | 'invalid'; errors?: ProductAssuranceValidationError[] };

/**
 * Replace the document. Last-write-wins, for the same reason as the product
 * story: this is editorial copy, not a priced record that needs a revision
 * guard. The row is deleted only when the caller decides the content is gone;
 * an empty-but-valid document stays stored so switches/titles survive.
 */
export async function saveProductAssurance(
  db: D1Database,
  doc: ProductAssuranceDocument,
): Promise<ProductAssuranceSaveResult> {
  const errors = validateProductAssurance(doc);
  if (errors.length > 0) return { ok: false, reason: 'invalid', errors };

  const value = serializeProductAssurance(doc);
  if (new TextEncoder().encode(value).length > PRODUCT_ASSURANCE_LIMITS.json) {
    return { ok: false, reason: 'too_large' };
  }

  await db
    .prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    )
    .bind(PRODUCT_ASSURANCE_KEY, value)
    .run();
  return { ok: true };
}
