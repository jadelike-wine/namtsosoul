import type { APIRoute } from 'astro';
import { localeFromCookie, localized } from '../../../../features/i18n/locale';
import { env } from 'cloudflare:workers';
import {
  countAllProducts,
  getProductByPublicId,
  listProductsAfterId,
} from '../../../../features/products/db';
import { indexProducts } from '../../../../features/search';
import { getConfig } from '../../../../config';
import { getStoreSettings } from '../../../../features/settings/db';
import { parsePublicId } from '../../../../features/ids/publicId';
import { CACHE_TAG } from '../../../../features/cache/tags';
import { invalidateCacheTags } from '../../../../features/cache/purge';

export const prerender = false;

// One request stays comfortably below binding-operation limits even when every
// product needs an embedding, a Vectorize neighbour query, and a D1 update. The
// admin page automatically advances through these keyset batches.
const BATCH_SIZE = 5;

function nonNegativeInteger(value: FormDataEntryValue | null): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

// POST /api/admin/search/reindex — (re)build the semantic-search index from every
// product in bounded batches. JS advances automatically; without JS the redirect
// preserves the cursor and presents a "Continue reindex" button.
//
// The wire-format cursor is the LAST PROCESSED product's prod_ public ID ('' =
// start): admin output never carries a numeric row id, while the keyset itself
// stays on the integer id internally.
export const POST: APIRoute = async ({ request, redirect, cookies }) => {
  const tr = (en: string, zh: string) => localized(localeFromCookie(cookies.get('locale')?.value), en, zh);
  const wantsJson =
    request.headers.get('x-requested-with') === 'fetch' ||
    request.headers.get('accept')?.includes('application/json');
  const back = (msg: string, cursor: string | null = null, processed = 0, warn = false) => {
    const query = new URLSearchParams({ msg });
    if (cursor) {
      query.set('reindex_cursor', cursor);
      query.set('reindex_processed', String(processed));
    }
    if (warn) query.set('warn', 'cache-not-refreshed');
    return redirect(`/admin/settings?${query.toString()}#search`, 303);
  };
  const fail = (message: string, status = 400) =>
    wantsJson
      ? Response.json({ error: message }, { status })
      : back(message);

  const settings = await getStoreSettings(env.DB);
  const provider = settings.searchProvider ?? getConfig().search.provider;
  if (provider !== 'vector') {
    return fail(tr('Semantic search is off — enable it in Settings first.', '语义搜索已关闭，请先在设置中启用。'));
  }
  if (!env.AI || !env.VECTORIZE) {
    return fail(tr('Semantic search is unavailable — add the AI and VECTORIZE bindings first.', '语义搜索不可用，请先添加 AI 和 VECTORIZE 绑定。'));
  }

  const form = await request.formData();
  // Resolve the public-ID cursor to the internal keyset id. A cursor whose
  // product has since been deleted restarts from the top — indexing is
  // idempotent, so a repeat costs time, never correctness.
  const cursorPublicId = parsePublicId(form.get('cursor'), 'product');
  const cursorProduct = cursorPublicId ? await getProductByPublicId(env.DB, cursorPublicId) : null;
  const cursor = cursorProduct?.id ?? 0;
  const processedBefore = nonNegativeInteger(form.get('processed'));

  try {
    // Fetch one extra row to know whether another request is needed without a
    // separate look-ahead query. IDs are the keyset, so deletes cannot make us
    // skip or repeat rows the way OFFSET pagination can.
    const [rows, total] = await Promise.all([
      listProductsAfterId(env.DB, cursor, BATCH_SIZE + 1),
      countAllProducts(env.DB),
    ]);
    const batch = rows.slice(0, BATCH_SIZE);
    const n = await indexProducts(batch);
    const processed = Math.min(total, processedBefore + n);
    const done = rows.length <= BATCH_SIZE;
    const nextCursor = done ? null : (batch.at(-1)?.public_id ?? cursorPublicId);
    // One purge at completion, not one per five-row batch: the Free-plan purge
    // bucket is intentionally small and reindex advances batches rapidly.
    // `null` until the run finishes — intermediate batches have not purged yet,
    // and reporting `true` there would claim a freshness nobody established.
    let cacheInvalidated: boolean | null = null;
    if (done) {
      // The index is already rebuilt and committed, so the purge reports its
      // outcome: a cache miss must not turn a finished reindex into a 500.
      const cache = await invalidateCacheTags([CACHE_TAG.catalog]);
      cacheInvalidated = cache.status !== 'failed';
    }

    if (wantsJson) {
      return Response.json({ processed, total, nextCursor, done, cacheInvalidated });
    }
    return done
      ? back(
          tr(`Reindexed ${processed} product(s) into the semantic search index.`, `已将 ${processed} 件商品重新编入语义搜索索引。`),
          null,
          0,
          cacheInvalidated === false,
        )
      : back(
          tr(`Reindexed ${processed} of ${total} products. Continue to process the next batch.`, `已处理 ${processed} / ${total} 件商品，请继续处理下一批。`),
          nextCursor,
          processed,
        );
  } catch (err) {
    const message = tr(`Reindex failed: ${(err as Error).message}`, `重新索引失败：${(err as Error).message}`);
    return wantsJson
      ? Response.json({ error: message }, { status: 500 })
      : back(message, cursorPublicId, processedBefore);
  }
};
