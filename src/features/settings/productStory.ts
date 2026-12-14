import type { D1Database } from '@cloudflare/workers-types';

/**
 * Store-wide product-page storytelling: the runtime document behind the lower
 * "brand & craft" blocks on the default theme's product page.
 *
 * ONE versioned JSON document in `settings` (the same shape of problem as
 * shipping): it is small, bounded, and always read whole, so a single row buys
 * atomic replacement without a new table, a join, or a partial-write window.
 * The middleware already reads every setting row, so the storefront pays no
 * extra query for this content.
 *
 * The merchant edits it at Admin → Product story. Per-product narrative
 * (short description, specs, About the design) is NOT duplicated here: this
 * document is the same on every product page by design.
 */

export const PRODUCT_STORY_KEY = 'product_story';

/** Bump if the shape ever changes incompatibly. Reads reject unknown versions
 *  instead of guessing, so a rollback hides the section rather than renders it
 *  half-interpreted. */
export const PRODUCT_STORY_SCHEMA_VERSION = 1;

/** Two fixed slots is the whole product: one craft block and one brand block.
 *  A generic page builder is deliberately out of scope. */
export const PRODUCT_STORY_BLOCKS = 2;

export const PRODUCT_STORY_LIMITS = {
  eyebrow: 60,
  title: 80,
  body: 5000,
  alt: 160,
  linkText: 40,
  href: 500,
  json: 32 * 1024,
} as const;

/** One image-and-text block. Blank fields are legitimate: a block with neither
 *  title nor body is simply not rendered. */
export interface ProductStoryBlock {
  /** Small uppercase line above the title. */
  eyebrow: string;
  title: string;
  /** Markdown source. Rendered with the SAME renderMarkdown() trust boundary
   *  as pages and product descriptions (html:false), so authored raw HTML is
   *  escaped text, never markup. */
  body: string;
  /** Media-library object key, or null for a text-only block. */
  imageKey: string | null;
  /** Alt text for the image. Required whenever imageKey is set. */
  imageAlt: string;
  /** Optional call to action. Both halves are required together. */
  linkText: string;
  linkHref: string;
}

export interface ProductStoryDocument {
  schema: number;
  enabled: boolean;
  /** Always PRODUCT_STORY_BLOCKS entries; empty ones are skipped at render. */
  blocks: ProductStoryBlock[];
}

export type ParsedProductStory =
  | { status: 'absent' }
  | { status: 'valid'; config: ProductStoryDocument }
  | { status: 'invalid'; error: string };

export interface ProductStoryValidationError {
  blockIndex?: number;
  field?: 'document' | 'title' | 'eyebrow' | 'body' | 'image' | 'imageAlt' | 'link';
  message: string;
}

export function blankStoryBlock(): ProductStoryBlock {
  return {
    eyebrow: '',
    title: '',
    body: '',
    imageKey: null,
    imageAlt: '',
    linkText: '',
    linkHref: '',
  };
}

export function blankProductStory(): ProductStoryDocument {
  return {
    schema: PRODUCT_STORY_SCHEMA_VERSION,
    enabled: true,
    blocks: Array.from({ length: PRODUCT_STORY_BLOCKS }, blankStoryBlock),
  };
}

/** True when the block carries anything a shopper could see. An image alone is
 *  a valid block; a link alone is not enough to carry a section. */
export function storyBlockHasContent(block: ProductStoryBlock): boolean {
  return Boolean(
    block.title.trim() ||
      block.eyebrow.trim() ||
      block.body.trim() ||
      block.imageKey ||
      block.linkText.trim() ||
      block.linkHref.trim(),
  );
}

export function storyBlockRenders(block: ProductStoryBlock): boolean {
  return Boolean(block.title.trim() || block.body.trim());
}

/**
 * A link target is rendered straight into an <a href>. Only a same-site path or
 * an explicit http(s) URL is accepted — never javascript:, data:, or a
 * protocol-relative //host that leaves the store silently.
 */
export function safeStoryHref(href: string): boolean {
  const value = href.trim();
  if (!value) return false;
  if (value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')) return true;
  return /^https?:\/\/[^\s]+$/i.test(value);
}

/** Validation shared by the save path and the read path, so a hand-edited row
 *  cannot reach a shopper through a check the editor never ran. */
export function validateProductStory(doc: ProductStoryDocument): ProductStoryValidationError[] {
  const errors: ProductStoryValidationError[] = [];
  if (typeof doc.enabled !== 'boolean') {
    errors.push({ field: 'document', message: 'Enabled must be true or false.' });
  }
  if (!Array.isArray(doc.blocks)) {
    errors.push({ field: 'document', message: 'Blocks must be a list.' });
    return errors;
  }
  if (doc.blocks.length > PRODUCT_STORY_BLOCKS) {
    errors.push({
      field: 'document',
      message: `At most ${PRODUCT_STORY_BLOCKS} story blocks are supported.`,
    });
  }

  doc.blocks.forEach((block, blockIndex) => {
    if (!block || typeof block !== 'object') {
      errors.push({ blockIndex, field: 'document', message: 'Malformed story block.' });
      return;
    }
    const title = block.title ?? '';
    const eyebrow = block.eyebrow ?? '';
    const body = block.body ?? '';
    const alt = block.imageAlt ?? '';
    const linkText = block.linkText ?? '';
    const linkHref = block.linkHref ?? '';

    for (const [field, value, cap, label] of [
      ['title', title, PRODUCT_STORY_LIMITS.title, 'Title'],
      ['eyebrow', eyebrow, PRODUCT_STORY_LIMITS.eyebrow, 'Eyebrow'],
      ['body', body, PRODUCT_STORY_LIMITS.body, 'Body'],
      ['imageAlt', alt, PRODUCT_STORY_LIMITS.alt, 'Image alt text'],
      ['link', linkText, PRODUCT_STORY_LIMITS.linkText, 'Link text'],
    ] as const) {
      if (value.length > cap) {
        errors.push({
          blockIndex,
          field,
          message: `${label} must be ${cap} characters or fewer.`,
        });
      }
    }

    const imageKey = block.imageKey ?? null;
    if (imageKey != null && (typeof imageKey !== 'string' || !imageKey.trim())) {
      errors.push({ blockIndex, field: 'image', message: 'Choose an image from the media library.' });
    }
    if (imageKey && !alt.trim()) {
      // Not cosmetic: an image without alt text is unreadable to a screen reader.
      errors.push({ blockIndex, field: 'imageAlt', message: 'Image alt text is required with an image.' });
    }

    const hasText = Boolean(title.trim() || body.trim());
    if (imageKey && !hasText) {
      errors.push({
        blockIndex,
        field: 'title',
        message: 'Add a title or body so the image has something to sit beside.',
      });
    }

    // Both or neither: a label with no destination (or vice versa) is a
    // half-configured link, not a design choice.
    if (Boolean(linkText.trim()) !== Boolean(linkHref.trim())) {
      errors.push({
        blockIndex,
        field: 'link',
        message: 'Enter both link text and a link, or leave both blank.',
      });
    }
    if (linkHref.trim() && !safeStoryHref(linkHref)) {
      errors.push({
        blockIndex,
        field: 'link',
        message: 'Link must be a path like /pages/care or an http(s) URL.',
      });
    }
    if (linkHref.length > PRODUCT_STORY_LIMITS.href) {
      errors.push({
        blockIndex,
        field: 'link',
        message: `Link must be ${PRODUCT_STORY_LIMITS.href} characters or fewer.`,
      });
    }
  });

  return errors;
}

/** Coerce one stored block entry into the full shape. Tolerant on purpose: a
 *  missing key is an empty field, not a crash. */
function normalizeBlock(value: unknown): ProductStoryBlock {
  const raw = (value ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const imageKey = str(raw.imageKey).trim();
  return {
    eyebrow: str(raw.eyebrow),
    title: str(raw.title),
    body: str(raw.body),
    imageKey: imageKey || null,
    imageAlt: str(raw.imageAlt),
    linkText: str(raw.linkText),
    linkHref: str(raw.linkHref),
  };
}

/**
 * Read the stored row. Never throws: absent, corrupt, and unsupported all
 * resolve to a state the storefront can safely ignore.
 */
export function parseProductStory(raw: string | null | undefined): ParsedProductStory {
  if (raw == null || raw === '') return { status: 'absent' };
  // The middleware reads this row on every document; refuse an unreasonably
  // large one rather than parsing it on every page load.
  if (new TextEncoder().encode(raw).length > PRODUCT_STORY_LIMITS.json) {
    return { status: 'invalid', error: 'The stored story configuration is too large.' };
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { status: 'invalid', error: 'The stored story configuration is not valid JSON.' };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { status: 'invalid', error: 'The stored story configuration is not an object.' };
  }

  const doc = value as Record<string, unknown>;
  if (doc.schema !== PRODUCT_STORY_SCHEMA_VERSION) {
    return {
      status: 'invalid',
      error: `Unsupported story schema version ${String(doc.schema)}.`,
    };
  }
  if (typeof doc.enabled !== 'boolean' || !Array.isArray(doc.blocks)) {
    return { status: 'invalid', error: 'The stored story configuration is malformed.' };
  }
  if (doc.blocks.length > PRODUCT_STORY_BLOCKS) {
    return { status: 'invalid', error: 'The stored story configuration has too many blocks.' };
  }

  const normalized: ProductStoryDocument = {
    schema: PRODUCT_STORY_SCHEMA_VERSION,
    enabled: doc.enabled,
    blocks: [
      ...doc.blocks.map(normalizeBlock),
      ...Array.from(
        { length: PRODUCT_STORY_BLOCKS - Math.min(doc.blocks.length, PRODUCT_STORY_BLOCKS) },
        blankStoryBlock,
      ),
    ],
  };

  const errors = validateProductStory(normalized);
  if (errors.length > 0) {
    return { status: 'invalid', error: errors[0]!.message };
  }
  return { status: 'valid', config: normalized };
}

/**
 * Every media key the stored document references, read WITHOUT requiring the
 * document to be valid — otherwise a corrupt row would look unused to the media
 * library and its file could be deleted out from under it.
 */
export function productStoryImageKeys(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return [];
    const blocks = (value as { blocks?: unknown }).blocks;
    if (!Array.isArray(blocks)) return [];
    const keys = new Set<string>();
    for (const entry of blocks) {
      if (typeof entry !== 'object' || entry === null) continue;
      const key = (entry as { imageKey?: unknown }).imageKey;
      if (typeof key === 'string' && key.trim()) keys.add(key.trim());
    }
    return [...keys];
  } catch {
    return [];
  }
}

export function serializeProductStory(doc: ProductStoryDocument): string {
  return JSON.stringify(doc);
}

export type ProductStorySaveResult =
  | { ok: true }
  | { ok: false; reason: 'too_large' | 'invalid'; errors?: ProductStoryValidationError[] };

/**
 * Replace the document. Last-write-wins is deliberate: two blocks of editorial
 * copy do not justify the revision guard shipping needs for prices, and the
 * middleware reads this row on every page, so the write is a single upsert.
 * An empty document row is deleted, restoring "not configured".
 */
export async function saveProductStory(
  db: D1Database,
  doc: ProductStoryDocument,
): Promise<ProductStorySaveResult> {
  const errors = validateProductStory(doc);
  if (errors.length > 0) return { ok: false, reason: 'invalid', errors };

  const value = serializeProductStory({ ...doc, schema: PRODUCT_STORY_SCHEMA_VERSION });
  if (new TextEncoder().encode(value).length > PRODUCT_STORY_LIMITS.json) {
    return { ok: false, reason: 'too_large' };
  }

  await db
    .prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    )
    .bind(PRODUCT_STORY_KEY, value)
    .run();
  return { ok: true };
}
