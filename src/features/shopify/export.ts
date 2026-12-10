import type { D1Database } from '@cloudflare/workers-types';
import type { StorageProvider } from '../storage/provider';
import {
  buildExportPackage,
  type BuiltExport,
} from './mapping';
import { writeZip, type ZipEntry } from './zip';
import {
  listProductSnapshots,
  listCustomersAfterId,
  listOrderSnapshots,
  listUrlAliases,
  listMetafields,
  createExportJob,
  finishExportJob,
  listExpiredExportJobs,
  type ProductSnapshot,
  type CustomerRow,
  type OrderSnapshot,
} from './db';
import { listCategories } from '../categories/db';
import { listPages } from '../pages/db';
import type { Category } from '../categories/db';
import type { Page } from '../pages/db';
import { signToken, verifyToken } from '../auth/token';

/**
 * Export service — the only layer that touches D1, R2, and crypto.
 *
 * It pages the database (so a 10k-order store never holds the whole thing
 * in one query), assembles the pure `BuiltExport` files, zips them, writes
 * the ZIP to R2 under a PRIVATE prefix, records an audit row, and returns a
 * short-lived signed download URL. Every dependency is passed in, so the
 * unit tests drive it with in-memory fakes and a fake clock.
 *
 * SECURITY: the ZIP lives at a non-public R2 key and is served ONLY through
 * `/api/admin/shopify/download` after the signed token verifies. The token
 * is HMAC-signed with AUTH_SECRET and expires (default 15 min), so a leaked
 * link is useless after that window. No customer passwords or payment
 * secrets are ever part of any file (minshop does not store them).
 */

export interface ExportService {
  build(): Promise<StoreExportResult>;
}

export interface StoreExportResult {
  jobPublicId: string;
  zipKey: string;
  zipBytes: number;
  /** Absolute URL the admin UI links (valid until `expiresInSeconds`). */
  downloadUrl: string;
  /** How long the download link stays valid, in seconds. */
  expiresInSeconds: number;
  fileCount: number;
  counts: BuiltExport['counts'];
}

export interface ExportServiceOptions {
  db: D1Database;
  storage: StorageProvider;
  /** HMAC key for the download token (env.AUTH_SECRET). */
  authSecret: string;
  /** Admin identity, recorded in the audit row. */
  actor: string;
  storeName: string;
  currency: string;
  /** Absolute image base for products.csv (IMAGE_BASE_URL or store origin). */
  imageBaseUrl: string;
  /** Shopify inventory location name (default "Shopify"). */
  locationName?: string;
  /** R2 prefix for the private ZIPs. Defaults to 'shopify-exports/'. */
  storagePrefix?: string;
  /** Download-link TTL, seconds. Default 900 (15 min). */
  linkTtlSeconds?: number;
  /** Which file kinds to include. Default = the full package. */
  parts?: string[];
}

const PAGE = 500; // keyset page size: bounds each D1 read + one products.csv chunk

export function createExportService(opts: ExportServiceOptions): ExportService {
  const prefix = opts.storagePrefix ?? 'shopify-exports/';

  return {
    async build(): Promise<StoreExportResult> {
      // ── 1. Page every source table (streaming accumulation). ──────────
      const products = await pageAll(async (after, limit) =>
        listProductSnapshots(opts.db, after, limit),
      );
      const customers = await pageAll(async (after, limit) =>
        listCustomersAfterId(opts.db, after, limit),
      );
      const orders = await pageAll(async (after, limit) =>
        listOrderSnapshots(opts.db, after, limit),
      );
      const aliases = await listUrlAliases(opts.db);
      const metafields = await listMetafields(opts.db);
      const categories: Category[] = await listCategories(opts.db);
      const pages: Page[] = await listPages(opts.db);

      const media = await listMedia(opts.db);

      // ── 2. Pure mapping → every file as a text string. ────────────────
      const built = buildExportPackage({
        products,
        customers,
        orders,
        aliases,
        categories,
        pages,
        metafields,
        media,
        locationName: opts.locationName ?? 'Shopify',
        currency: opts.currency,
        imageBaseUrl: opts.imageBaseUrl,
        storeName: opts.storeName,
      });

      // ── 3. ZIP (store method — correct + fast, no compression needed
      //      for already-compact CSV/JSONL text). ─────────────────────────
      const fileNames = Object.keys(built.files);
      const stamp = Math.floor(Date.now() / 1000);
      const zipEntries: ZipEntry[] = fileNames.map((name) => ({
        name,
        data: new TextEncoder().encode(built.files[name]),
        mtimeSeconds: stamp,
      }));
      const zip = writeZip(zipEntries);

      // ── 4. Persist to private R2 + audit row + signed link. ───────────
      const now = Math.floor(Date.now() / 1000);
      const jobPublicId = `exp_${randomToken(16)}`;
      const zipKey = `${prefix}${jobPublicId}.zip`;
      await opts.storage.put(zipKey, toArrayBuffer(zip), 'application/zip', {
        cacheControl: 'private, no-store',
      });

      const jobId = await createExportJob(opts.db, {
        public_id: jobPublicId,
        actor: opts.actor,
        parts: (opts.parts ?? fileNames).join(','),
      });

      // The SHA-256 is computed over the exact bytes we stored, so an operator
      // can verify a download offline (`shasum -a 256 export.zip`).
      const zipSha256 = await sha256Hex(zip);

      await finishExportJob(opts.db, jobId, {
        status: 'done',
        fileCount: fileNames.length,
        zipKey,
        zipBytes: zip.length,
        zipSha256,
      });

      const ttl = opts.linkTtlSeconds ?? 900;
      const token = await signToken(jobPublicId, opts.authSecret, ttl, now);
      const downloadUrl = `/api/admin/shopify/download?token=${encodeURIComponent(token)}`;

      return {
        jobPublicId,
        zipKey,
        zipBytes: zip.length,
        downloadUrl,
        expiresInSeconds: ttl,
        fileCount: fileNames.length,
        counts: built.counts,
      };
    },
  };
}

/** Verify + fetch a stored export ZIP by its signed token. */
export async function fetchExportZip(
  db: D1Database,
  storage: StorageProvider,
  authSecret: string,
  token: string,
): Promise<{ zip: Uint8Array; jobPublicId: string } | null> {
  const payload = await verifyToken(token, authSecret, Math.floor(Date.now() / 1000));
  if (!payload) return null;
  const row = await db
    .prepare(
      `SELECT zip_key FROM shopify_export_jobs WHERE public_id = ? AND status = 'done'`,
    )
    .bind(payload)
    .first<{ zip_key: string }>();
  if (!row?.zip_key) return null;
  const obj = await storage.get(row.zip_key);
  if (!obj) return null;
  // StoredObject.body is a ReadableStream, which has no arrayBuffer() of its
  // own — a Response wrapper gives us one while keeping the bytes unparsed.
  const buf = new Uint8Array(await new Response(obj.body).arrayBuffer());
  return { zip: buf, jobPublicId: payload };
}

// ── Helpers ───────────────────────────────────────────────────────────────

/**
 * Delete migration ZIPs older than `maxAgeDays` from private R2 and mark
 * their audit rows cleaned. Called by the scheduled sweep in src/worker.ts;
 * the audit row stays (compliance), only the object goes.
 *
 * Idempotent: a second sweep sees status 'cleaned' and skips. A delete
 * failure leaves the row 'done' so the next sweep retries.
 */
export async function cleanupExpiredExports(
  db: D1Database,
  storage: StorageProvider,
  maxAgeDays = 30,
): Promise<number> {
  const jobs = await listExpiredExportJobs(db, maxAgeDays);
  let cleaned = 0;
  for (const job of jobs) {
    if (!job.zip_key) continue;
    const key = job.zip_key;
    try {
      await storage.delete(key);
    } catch (err) {
      console.error(`Expired export ${job.public_id}: R2 delete failed, will retry:`, err);
      continue;
    }
    // The object is gone: NULL the key so a later sweep can't double-delete,
    // and keep the audit row (status 'cleaned') for the compliance trail.
    await db
      .prepare(
        `UPDATE shopify_export_jobs
            SET status = 'cleaned', zip_key = NULL, zip_bytes = 0, zip_sha256 = NULL, error = ?
          WHERE id = ?`,
      )
      .bind(`ZIP expired and cleaned after ${maxAgeDays} days`, job.id)
      .run();
    cleaned++;
  }
  return cleaned;
}

async function pageAll<T>(
  fetch: (afterId: number, limit: number) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  let after = 0;
  for (;;) {
    const page = await fetch(after, PAGE);
    if (page.length === 0) break;
    out.push(...page);
    if (page.length < PAGE) break;
    after = lastKey(page);
  }
  return out;
}

/** Keyset cursor: the last row's id (products/customers/orders all key on id). */
function lastKey<T>(page: T[]): number {
  const last = page[page.length - 1] as unknown as { id: number };
  return last.id;
}

/** Media library rows, keyset-paged (the manifest indexes every image). */
async function listMedia(db: D1Database): Promise<Array<{
  image_key: string;
  mime_type: string | null;
  size_bytes: number | null;
  width: number | null;
  height: number | null;
}>> {
  const out: Array<{
    image_key: string;
    mime_type: string | null;
    size_bytes: number | null;
    width: number | null;
    height: number | null;
  }> = [];
  let after = 0;
  for (;;) {
    const { results } = await db
      .prepare(
        `SELECT id, image_key, mime_type, size_bytes, width, height
           FROM media WHERE id > ? ORDER BY id ASC LIMIT ?`,
      )
      .bind(after, PAGE)
      .all<{ id: number } & (typeof out)[number]>();
    if (!results || results.length === 0) break;
    for (const r of results) {
      out.push({
        image_key: r.image_key,
        mime_type: r.mime_type,
        size_bytes: r.size_bytes,
        width: r.width,
        height: r.height,
      });
    }
    if (results.length < PAGE) break;
    after = results[results.length - 1].id;
  }
  return out;
}

/**
 * A Uint8Array view can be backed by a region of a larger ArrayBuffer (that is
 * what a DataView-based writer hands back), so slice to the exact bytes before
 * handing them to the storage port — R2 would otherwise persist the slack.
 */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Lowercase hex SHA-256 of the archive bytes (audit + offline verification). */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 128-bit random hex, base36-safe, for job ids + R2 keys. */
function randomToken(bytes: number): string {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Re-export for tests + the admin UI.
export type { ProductSnapshot, CustomerRow, OrderSnapshot };
