/**
 * Admin write outcomes that the merchant has to know about, carried in the URL
 * of the redirect that follows a POST.
 *
 * WHY a URL parameter: admin mutations are plain HTML form posts that answer
 * with a 303. The request that failed has already committed its D1 write, so
 * the only honest options are (a) a 303 to a page that says what really
 * happened, or (b) a bare 500 that makes a completed save look like a failure —
 * which is what merchants act on by submitting the form again. (a) is the
 * progressive-enhancement path: it also works with JavaScript disabled.
 *
 * Copy lives here, next to the codes, so every screen says the same thing and a
 * test can pin it. Each message must be true for the code it belongs to: what
 * completed, and what the merchant must NOT do next.
 */

export type AdminWarningCode =
  | 'cache-not-refreshed'
  | 'created-without-file'
  | 'created-without-categories'
  | 'created-without-image'
  | 'saved-without-file'
  | 'saved-without-categories'
  | 'saved-without-image';

export interface AdminWarning {
  /** Short, specific headline. */
  title: string;
  /** Sentence-per-line detail. */
  detail: string[];
}

const WARNINGS: Record<AdminWarningCode, AdminWarning> = {
  // The write committed and only the cache invalidation failed. This is the
  // message that replaces the misleading generic 500.
  'cache-not-refreshed': {
    title: 'Saved, but the storefront cache was not cleared',
    detail: [
      'Your change is saved in the database and was not rolled back.',
      'Clearing the cached copy of the storefront failed, so shoppers may keep seeing the previous version for up to 10 minutes.',
      'Do not save this again to fix it — reload this page. If the storefront is still out of date after ten minutes, report workers_cache_purge_failed from the Worker logs.',
    ],
  },
  'created-without-file': {
    title: 'Product created, but its downloadable file was not saved',
    detail: [
      'The product row exists and is listed here. Its file upload failed, so the product has no deliverable yet.',
      'Open the product and upload the file again — do not create the product a second time.',
    ],
  },
  'created-without-image': {
    title: 'Product created, but its main photo was not set',
    detail: [
      'The product row and its photo are saved — the photo is in the media library and linked to this product.',
      'Promoting it to the main photo failed, so the storefront may show the product without an image.',
      'Open the product and pick the photo again — do not create the product a second time.',
    ],
  },
  'created-without-categories': {
    title: 'Product created, but its categories were not saved',
    detail: [
      'The product row exists and is listed here. Writing its category selection failed, so it may not appear under the categories you chose.',
      'Open the product and save its categories again — do not create the product a second time.',
    ],
  },
  'saved-without-categories': {
    title: 'Product saved, but its categories were not saved',
    detail: [
      'Your other changes are saved. Writing the category selection failed, so the product may not appear under the categories you chose.',
      'Save the categories again on this page — do not re-enter the rest of the form.',
    ],
  },
  'saved-without-image': {
    title: 'Product saved, but its main photo was not updated',
    detail: [
      'Your other changes are saved. The new photo is in the media library, but linking it to this product as its main photo failed.',
      'Reload this page and choose the photo again from the library — do not re-enter the rest of the form.',
    ],
  },
  'saved-without-file': {
    title: 'Product saved, but its downloadable file was not saved',
    detail: [
      'Your other changes are saved. The file upload for this product failed.',
      'Upload the file again on this page — do not re-enter the rest of the form.',
    ],
  },
};

const CODES = Object.keys(WARNINGS) as AdminWarningCode[];

const isCode = (value: string): value is AdminWarningCode =>
  (CODES as string[]).includes(value);

/**
 * Read `?warn=` values (repeated or comma-separated) off a redirect target.
 * Unknown codes are dropped: a stale bookmark must not break an admin page.
 */
export function parseAdminWarnings(params: URLSearchParams | string): AdminWarningCode[] {
  const source = typeof params === 'string' ? new URLSearchParams(params) : params;
  const seen = new Set<AdminWarningCode>();
  for (const raw of source.getAll('warn')) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (isCode(trimmed)) seen.add(trimmed);
    }
  }
  return [...seen];
}

/** Resolve codes to display copy, in a stable order. */
export function adminWarnings(params: URLSearchParams | string): AdminWarning[] {
  return parseAdminWarnings(params).map((code) => WARNINGS[code]);
}

/**
 * Add warning codes to a redirect target without dropping filters, sort, or an
 * existing `error`. Relative hrefs only — the admin never redirects off-origin.
 */
export function withAdminWarnings(href: string, codes: AdminWarningCode[]): string {
  if (codes.length === 0) return href;
  const url = new URL(href, 'https://admin.invalid');
  const merged = new Set([...parseAdminWarnings(url.searchParams), ...codes]);
  url.searchParams.delete('warn');
  url.searchParams.set('warn', [...merged].join(','));
  return `${url.pathname}${url.search}`;
}
