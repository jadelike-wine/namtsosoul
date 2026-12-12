import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  getProduct,
  getProductByPublicId,
  listProductImages,
  syncPrimaryImage,
  updateProduct,
  deleteProduct,
  setProductFile,
} from '../../../../features/products/db';
import { parseProductForm } from '../../../../features/products/form';
import { zonesRequireWeight } from '../../../../features/shipping/calculator';
import { shippingFor } from '../../../../features/shipping/effective';
import { uniqueSlug } from '../../../../features/products/slug';
import {
  setProductCategories,
  getCategoriesByPublicIds,
} from '../../../../features/categories/db';
import {
  applyVariantForm,
  validateVariantWeights,
  listVariants,
  listExtras,
  seedBraceletSizes,
} from '../../../../features/products/variants';
import { validateImage } from '../../../../features/products/image';
import { optimizeUpload } from '../../../../features/products/imageOptimize';
import { uploadMedia } from '../../../../features/media/upload';
import {
  attachMediaToProduct,
  replaceProductImageFromMedia,
} from '../../../../features/media/db';
import { getStorage, getFileStorage } from '../../../../features/storage';
import { uploadDigitalFile, validateDigitalFile } from '../../../../features/products/digitalFile.ts';
import { attachmentActive } from '../../../../features/digitalDelivery/rollout.ts';
import { indexProduct, unindexProduct } from '../../../../features/search';
import { parsePublicId } from '../../../../features/ids/publicId';
import { recordUrlAlias } from '../../../../features/shopify/db';
import { CACHE_TAG } from '../../../../features/cache/tags';
import { invalidateCacheTags } from '../../../../features/cache/purge';
import { withAdminWarnings, type AdminWarningCode } from '../../../../features/admin/notices';
import {
  runWritebackSteps,
  type WritebackStep,
} from '../../../../features/admin/steps';
import { localeFromCookie, localized } from '../../../../features/i18n/locale';

export const prerender = false;

/** Pick the request's message language; see features/i18n/locale. */
type Tr = (en: string, zh: string) => string;

/**
 * The variants/extras editor submits public IDs (var_/xtra_ rows, pimg_ photo
 * choices) in its positionally-aligned arrays. applyVariantForm works on the
 * product's integer row ids, so translate IN PLACE here at the boundary —
 * internal writes stay integer. Returns an error for a reference that does not
 * belong to this product (a stale or tampered form), rather than guessing.
 */
async function resolveVariantFormIds(
  form: FormData,
  db: typeof env.DB,
  productId: number,
  tr: Tr,
): Promise<string | null> {
  const variants = new Map(
    (await listVariants(db, productId, true)).map((v) => [v.public_id ?? '', v.id]),
  );
  const extras = new Map(
    (await listExtras(db, productId, true)).map((e) => [e.public_id ?? '', e.id]),
  );
  const images = new Map(
    (await listProductImages(db, productId)).map((i) => [i.public_id ?? '', i.id]),
  );

  const translate = (
    field: string,
    map: Map<string, number>,
    kind: 'variant' | 'extra' | 'productImage',
  ): boolean => {
    const values = form.getAll(field).map((v) => String(v));
    if (values.length === 0) return true;
    const out: string[] = [];
    for (const raw of values) {
      const value = raw.trim();
      if (!value) {
        out.push('');
        continue;
      }
      const parsed = parsePublicId(value, kind);
      const id = parsed ? map.get(parsed) : undefined;
      if (id === undefined) return false;
      out.push(String(id));
    }
    form.delete(field);
    for (const v of out) form.append(field, v);
    return true;
  };

  if (!translate('v_id', variants, 'variant') || !translate('v_remove', variants, 'variant')) {
    return tr(
      'One of the variants no longer exists — reload and try again.',
      '有一个规格已不存在，请刷新页面后重试。',
    );
  }
  if (!translate('e_id', extras, 'extra') || !translate('e_remove', extras, 'extra')) {
    return tr(
      'One of the add-ons no longer exists — reload and try again.',
      '有一个附加选项已不存在，请刷新页面后重试。',
    );
  }
  if (!translate('v_image', images, 'productImage')) {
    return tr(
      'One of the variant photos no longer exists — reload and try again.',
      '有一张规格图片已不存在，请刷新页面后重试。',
    );
  }
  return null;
}

// POST /api/admin/products/:id — update (with optional image replace), or delete
// when `_action=delete`. :id is the prod_ public ID; numeric ids are not accepted.
export const POST: APIRoute = async ({ request, params, redirect, locals, cookies }) => {
  const publicId = parsePublicId(params.id, 'product');
  const existing = publicId ? await getProductByPublicId(env.DB, publicId) : null;
  if (!publicId || !existing) return new Response(localized(localeFromCookie(cookies.get('locale')?.value), 'Not found', '未找到'), { status: 404 });
  const id = existing.id;
  // The messages below reach the merchant through a redirect, so they are
  // composed here rather than in a template — pick the language now.
  const tr: Tr = (en, zh) => localized(localeFromCookie(cookies.get('locale')?.value), en, zh);

  const form = await request.formData();
  const storage = getStorage();

  if (String(form.get('_action')) === 'delete') {
    // Removes the product and its image ASSOCIATIONS. The files stay in the
    // media library — they may be used by other products or pages, and the
    // library is the only place an object is deleted.
    await deleteProduct(env.DB, id);
    try {
      await unindexProduct(id); // no-op unless vector search is on
    } catch (err) {
      console.error('Search unindex (delete) failed:', err);
    }
    // The delete is committed. A cache that would not clear is reported, never
    // raised: a 500 here tells the merchant the delete failed, and the obvious
    // retry is a second delete of something that is already gone.
    const cache = await invalidateCacheTags([CACHE_TAG.catalog, CACHE_TAG.product(publicId)]);
    const warnings: AdminWarningCode[] =
      cache.status === 'failed' ? ['cache-not-refreshed'] : [];
    return redirect(withAdminWarnings('/admin/products', warnings), 303);
  }

  const fail = (msg: string) =>
    redirect(`/admin/products/${publicId}/edit?error=${encodeURIComponent(msg)}`, 303);

  // The store's display unit, plus whether a blank weight would make this product
  // unsellable (every enabled zone prices by weight). Both come from settings the
  // request already loaded.
  const weightUnit = locals.settings?.weightUnit ?? 'g';
  const parsed = parseProductForm(form, {
    unit: weightUnit,
    requireWeight: zonesRequireWeight(shippingFor(locals.settings).config),
  });
  if ('error' in parsed) return fail(parsed.error);

  // Weights are checked before ANY write. applyVariantForm runs last, after the
  // image, product, and category mutations — reporting the error from there left
  // a half-saved edit behind the failure page.
  const badWeight = validateVariantWeights(form, weightUnit);
  if (badWeight) return fail(badWeight);

  // Public-ID → row-id translation for the variants editor, before any write.
  const badReference = await resolveVariantFormIds(form, env.DB, id, tr);
  if (badReference) return fail(badReference);

  // The uploaded key is NOT written to products.image_key here: that reference
  // would be unguarded, and the media row is deletable until something claims
  // it. The gallery claim below is guarded, and syncPrimaryImage then derives
  // products.image_key from it.
  const image_key = existing.image_key ?? null;
  let uploadedMediaId: number | null = null;
  const file = form.get('image');
  if (file instanceof File && file.size > 0) {
    const imgErr = validateImage(file);
    if (imgErr) return fail(imgErr);
    const media = await uploadMedia(env.DB, storage, await optimizeUpload(file), file.name);
    uploadedMediaId = media.id;
  }
  const deliverable = form.get('deliverable');
  if (attachmentActive() && deliverable instanceof File && deliverable.size > 0) {
    const fileError = validateDigitalFile(deliverable);
    if (fileError) return fail(fileError);
  }

  // Keep the slug stable on rename: use the form's slug field (pre-filled with
  // the current slug), falling back to the existing slug, then the name.
  const slugBase = String(form.get('slug') ?? '').trim() || existing.slug || parsed.data.name;
  const slug = await uniqueSlug(env.DB, slugBase, id);

  // Claim the image BEFORE committing anything else. A failed claim then aborts
  // with nothing written; doing it afterwards reported an image error while the
  // name, price, and stock edits had already been saved.
  if (uploadedMediaId !== null) {
    // Repoint the gallery row at the new media, guarded on that row still
    // existing. The replaced object is NOT deleted: it stays in the library,
    // where it may be reused or removed deliberately once nothing uses it.
    const claimed = image_key
      ? await replaceProductImageFromMedia(env.DB, id, image_key, uploadedMediaId)
      : false;
    if (!claimed) {
      // Either the product had no gallery row to repoint, or it did and the
      // media vanished. Attaching distinguishes the two and reports properly.
      const attached = await attachMediaToProduct(env.DB, id, uploadedMediaId);
      if (!attached.ok) return fail(attached.error);
    }
  }

  await updateProduct(env.DB, id, { ...parsed.data, image_key, slug });
  // If the slug moved, record the old URL so a future Shopify export can 301 it
  // (and the sitemap's llms.txt / search indexes keep working). Fire-and-forget:
  // a missing alias table must never break a product save.
  if (existing.slug && slug !== existing.slug) {
    try {
      await recordUrlAlias(env.DB, {
        resource_kind: 'product',
        resource_id: id,
        old_url: `/products/${existing.slug}`,
        new_url: `/products/${slug}`,
      });
    } catch (err) {
      console.error('Record product URL alias failed:', err);
    }
  }
  // Replace category links (empty set clears them). Membership arrives as cat_
  // public IDs and is resolved to row ids here at the boundary.
  const categoryPublicIds = form
    .getAll('category')
    .map((v) => parsePublicId(v, 'category'))
    .filter((v): v is string => v !== null);

  // From here the edit is COMMITTED, so a failing follow-up step reports what
  // it is instead of raising — the save is not rolled back, and a generic 500
  // would make the merchant redo an edit that already landed.
  //
  // The attachment gates stay inline on their own sites (release 4 owns them, and
  // an earlier build must not execute them) — see rollout-gates.test.mjs.
  const fileSteps: WritebackStep<AdminWarningCode>[] = [];
  if (attachmentActive() && deliverable instanceof File && deliverable.size > 0) {
    fileSteps.push({
      code: 'saved-without-file',
      run: async () =>
        setProductFile(env.DB, id, await uploadDigitalFile(getFileStorage(), deliverable)),
    });
  } else if (attachmentActive() && form.get('remove_deliverable') != null) {
    fileSteps.push({
      code: 'saved-without-file',
      run: () => setProductFile(env.DB, id, null),
    });
  }

  const incomplete = await runWritebackSteps<AdminWarningCode>(
    [
      ...fileSteps,
      ...(uploadedMediaId !== null
        ? [
            {
              // products.image_key follows the gallery, so this runs after both.
              code: 'saved-without-image' as const,
              run: () => syncPrimaryImage(env.DB, id),
            },
          ]
        : []),
      {
        code: 'saved-without-categories' as const,
        run: async () => {
          const categoryIds = (await getCategoriesByPublicIds(env.DB, categoryPublicIds)).map(
            (c) => c.id,
          );
          await setProductCategories(env.DB, id, categoryIds);
        },
      },
    ],
    { onError: (code, err) => console.error(`Product update follow-up failed (${code}):`, err) },
  );

  // Variants + extras edited inline on the same form (no-op if none submitted).
  // A bad variant weight is reported rather than dropped: applyVariantForm
  // validates every weight before it writes anything.
  const variantResult = await applyVariantForm(env.DB, id, form, parsed.data.currency, weightUnit);
  if (variantResult.error) return fail(variantResult.error);
  if (form.get('bracelet_size_defaults')) {
    try {
      await seedBraceletSizes(env.DB, id, await getCategoriesByPublicIds(env.DB, categoryPublicIds), parsed.data.price_cents);
    } catch (err) {
      console.error('Product size defaults failed:', err);
      incomplete.push('saved-without-sizes');
    }
  }

  // Re-embed for semantic search (no-op unless vector search is on).
  try {
    const updated = await getProduct(env.DB, id);
    if (updated) await indexProduct(updated);
  } catch (err) {
    console.error('Search index (update) failed:', err);
  }

  const cache = await invalidateCacheTags([CACHE_TAG.catalog, CACHE_TAG.product(publicId)]);
  if (cache.status === 'failed') incomplete.push('cache-not-refreshed');
  return redirect(withAdminWarnings('/admin/products', incomplete), 303);
};
