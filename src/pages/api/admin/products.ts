import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  createProduct,
  deleteProduct,
  getProduct,
  syncPrimaryImage,
  setProductFile,
} from '../../../features/products/db';
import { setProductCategories, getCategoriesByPublicIds } from '../../../features/categories/db';
import { parsePublicId } from '../../../features/ids/publicId';
import { indexProduct } from '../../../features/search';
import { parseProductForm } from '../../../features/products/form';
import { zonesRequireWeight } from '../../../features/shipping/calculator';
import { shippingFor } from '../../../features/shipping/effective';
import { uniqueSlug } from '../../../features/products/slug';
import { validateImage } from '../../../features/products/image';
import { optimizeUpload } from '../../../features/products/imageOptimize';
import { uploadMedia } from '../../../features/media/upload';
import { attachMediaToProduct } from '../../../features/media/db';
import { getStorage, getFileStorage } from '../../../features/storage';
import { uploadDigitalFile, validateDigitalFile } from '../../../features/products/digitalFile.ts';
import { attachmentActive } from '../../../features/digitalDelivery/rollout.ts';
import { CACHE_TAG } from '../../../features/cache/tags';
import { invalidateCacheTags } from '../../../features/cache/purge';
import { withAdminWarnings, type AdminWarningCode } from '../../../features/admin/notices';
import { runWritebackSteps } from '../../../features/admin/steps';
import { seedBraceletSizes } from '../../../features/products/variants';

export const prerender = false;

const fail = (msg: string) => `/admin/products/new?error=${encodeURIComponent(msg)}`;

// POST /api/admin/products — create a product (with optional image), then redirect.
export const POST: APIRoute = async ({ request, redirect, locals }) => {
  const form = await request.formData();
  // The store's display unit, plus whether a blank weight would make this product
  // unsellable (every enabled zone prices by weight). Both come from settings the
  // request already loaded.
  const weightUnit = locals.settings?.weightUnit ?? 'g';
  const parsed = parseProductForm(form, {
    unit: weightUnit,
    requireWeight: zonesRequireWeight(shippingFor(locals.settings).config),
  });
  if ('error' in parsed) return redirect(fail(parsed.error), 303);

  let mediaIds: number[] = [];
  const files = (form.getAll('images') as unknown as File[]).filter(
    (f): f is File => f instanceof File && f.size > 0,
  );
  for (const file of files) {
    const imgErr = validateImage(file);
    if (imgErr) return redirect(fail(imgErr), 303);
    const media = await uploadMedia(env.DB, getStorage(), await optimizeUpload(file), file.name);
    mediaIds.push(media.id);
  }
  // Backward-compat: the edit form still sends a single `image` field.
  const legacyFile = form.get('image');
  if (legacyFile instanceof File && legacyFile.size > 0) {
    const imgErr = validateImage(legacyFile);
    if (imgErr) return redirect(fail(imgErr), 303);
    const media = await uploadMedia(env.DB, getStorage(), await optimizeUpload(legacyFile), legacyFile.name);
    mediaIds.push(media.id);
  }

  const deliverable = form.get('deliverable');
  if (attachmentActive() && deliverable instanceof File && deliverable.size > 0) {
    const fileError = validateDigitalFile(deliverable);
    if (fileError) return redirect(fail(fileError), 303);
  }

  // Slug from the optional slug field, else the name; made unique.
  const slugBase = String(form.get('slug') ?? '').trim() || parsed.data.name;
  const slug = await uniqueSlug(env.DB, slugBase);

  // image_key starts null and is derived from the gallery by syncPrimaryImage.
  // Writing the uploaded key here directly would be an UNGUARDED reference: the
  // media row is unreferenced until the attach lands, so a concurrent library
  // delete could leave the product pointing at an object that no longer exists.
  const productId = await createProduct(env.DB, { ...parsed.data, image_key: null, slug });

  // The media claim is the one post-insert step that still fails the request:
  // the row would otherwise advertise a photo the library may no longer own.
  // The claim needs a product id, so the row has to exist first — undo it rather
  // than leaving a half-made product behind for the next attempt to trip over.
  for (const mid of mediaIds) {
    const attached = await attachMediaToProduct(env.DB, productId, mid);
    if (!attached.ok) {
      await deleteProduct(env.DB, productId);
      return redirect(fail(attached.error), 303);
    }
  }

  // Category membership arrives as cat_ public IDs; resolve to row ids at the
  // boundary (unknown/stale values are dropped, matching the old invalid-id path).
  const categoryPublicIds = form
    .getAll('category')
    .map((v) => parsePublicId(v, 'category'))
    .filter((v): v is string => v !== null);

  // The product row is COMMITTED from here on. Every remaining step is an
  // attachment to that row, so none of them may answer with a bare 500: that
  // would report a successful create as a failure and invite a duplicate.
  // Instead each failure is recorded and the merchant is told exactly which
  // parts did not land.
  const incomplete = await runWritebackSteps<AdminWarningCode>([
    ...(attachmentActive() && deliverable instanceof File && deliverable.size > 0
      ? [
          {
            code: 'created-without-file' as const,
            run: async () => {
              const key = await uploadDigitalFile(getFileStorage(), deliverable);
              await setProductFile(env.DB, productId, key);
            },
          },
        ]
      : []),
    ...(mediaIds.length > 0
      ? [
          {
            // The photo is claimed and stays in the gallery even if this fails;
            // only the promoted products.image_key is stale. Survivable, so
            // report rather than undo the product.
            code: 'created-without-image' as const,
            run: () => syncPrimaryImage(env.DB, productId),
          },
        ]
      : []),
    {
      code: 'created-without-categories' as const,
      run: async () => {
        const categoryIds = (await getCategoriesByPublicIds(env.DB, categoryPublicIds)).map(
          (c) => c.id,
        );
        if (categoryIds.length > 0) await setProductCategories(env.DB, productId, categoryIds);
      },
    },
    ...(form.get('bracelet_size_defaults') ? [{
      code: 'created-without-sizes' as const,
      run: async () => seedBraceletSizes(env.DB, productId, await getCategoriesByPublicIds(env.DB, categoryPublicIds), parsed.data.price_cents),
    }] : []),
  ], {
    onError: (code, err) => console.error(`Product create follow-up failed (${code}):`, err),
  });

  // Keep the semantic-search index in sync (no-op unless vector search is on).
  // Never let an indexing hiccup block the create.
  const created = await getProduct(env.DB, productId);
  try {
    if (created) await indexProduct(created);
  } catch (err) {
    console.error('Search index (create) failed:', err);
  }

  // The row is already committed, so this reports instead of throwing: a
  // merchant whose cache purge failed must not be told the create failed.
  const cache = await invalidateCacheTags([
    CACHE_TAG.catalog,
    ...(created?.public_id ? [CACHE_TAG.product(created.public_id)] : []),
  ]);
  if (cache.status === 'failed') incomplete.push('cache-not-refreshed');

  // Send them where the remaining work can be finished: the new product's edit
  // page when a step is outstanding, otherwise the list they came from.
  const target =
    incomplete.length > 0 && created?.public_id
      ? `/admin/products/${created.public_id}/edit`
      : '/admin/products';
  return redirect(withAdminWarnings(target, incomplete), 303);
};
