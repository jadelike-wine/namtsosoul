import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getProductByPublicId, listProductImages } from '../../../../../features/products/db';
import { listProductOptions } from '../../../../../features/products/variants';
import { optionsAreSizes, saveStyle } from '../../../../../features/products/styles';
import { parsePublicId } from '../../../../../features/ids/publicId';
import { CACHE_TAG } from '../../../../../features/cache/tags';
import { invalidateCacheTags } from '../../../../../features/cache/purge';
import { isProductVideoKey } from '../../../../../features/media/url';
import { toMinorUnits, toMajorUnits } from '../../../../../money';
import { getConfig } from '../../../../../config';
import { localeFromCookie, localized } from '../../../../../features/i18n/locale';
import { shippingFor } from '../../../../../features/shipping/effective';
import { zonesRequireWeight } from '../../../../../features/shipping/calculator';

export const prerender = false;

export const POST: APIRoute = async ({ request, params, cookies, locals, redirect }) => {
  const productId = parsePublicId(params.id, 'product');
  const product = productId ? await getProductByPublicId(env.DB, productId) : null;
  if (!productId || !product) return new Response('Not found', { status: 404 });
  const tr = (en: string, zh: string) => localized(localeFromCookie(cookies.get('locale')?.value), en, zh);
  const back = (query = '') => redirect(`/admin/products/${productId}/edit${query}#product-styles`, 303);
  const fail = (message: string) => back(`?error=${encodeURIComponent(message)}`);
  const form = await request.formData();
  const label = String(form.get('label') ?? '').trim();
  const description = String(form.get('description') ?? '').trim();
  const rawPrice = String(form.get('price') ?? '').trim();
  const currency = getConfig().currency;
  const price = toMinorUnits(Number(rawPrice), currency);
  const whole = (field: string) => {
    const raw = String(form.get(field) ?? '').trim();
    return /^\d{1,9}$/.test(raw) ? Number(raw) : null;
  };
  const stock = whole('stock');
  const position = whole('position');
  const initialStock = whole('initial_stock');
  if (!label || label.length > 100 || description.length > 500 ||
    !/^\d+(?:\.\d+)?$/.test(rawPrice) || !Number.isSafeInteger(price) ||
    toMajorUnits(price, currency) !== Number(rawPrice) || stock === null || position === null) {
    return fail(tr('Enter a Style name, valid price, stock and display order. Keep the short description within 500 characters.',
      '请填写款式名称、有效售价、库存和排序。简短描述最多 500 字。'));
  }
  const rawStyleId = form.get('style_id');
  const styleId = parsePublicId(rawStyleId, 'variant');
  const options = await listProductOptions(env.DB, product.id);
  if (rawStyleId && (!styleId || initialStock === null || !options.styles.some((row) => row.public_id === styleId))) {
    return fail(tr('Reload the editor and try saving this Style again.', '请重新加载编辑器后再保存此款式。'));
  }
  if (!options.styles.length && !optionsAreSizes(product, options.variants)) {
    return fail(tr('The existing option group must contain sizes before you add Styles. Review it under Variants & add-ons.',
      '添加款式前，已有的选项组须为尺码。请在规格与附加选项中核对。'));
  }
  if (!options.styles.length && options.variants.length && form.get('confirm_sizes') !== '1') {
    return fail(tr('Confirm that the existing options should become sizes using Style pricing and stock.',
      '请确认将现有选项用作尺码，由款式统一定价和管理库存。'));
  }
  if (form.get('active') === '1' && product.requires_shipping && product.weight_grams == null &&
    zonesRequireWeight(shippingFor(locals.settings).config)) {
    return fail(tr('Set the product shipping weight before enabling a Style.',
      '启用款式前请填写商品的配送重量。'));
  }
  const imageIds = [...new Set(form.getAll('image'))];
  const gallery = new Map((await listProductImages(env.DB, product.id))
    .filter((image) => !isProductVideoKey(image.image_key)).map((image) => [image.public_id, image.id]));
  const images = imageIds.flatMap((raw) => {
    const id = gallery.get(parsePublicId(raw, 'productImage'));
    return id == null ? [] : [id];
  });
  if (images.length !== imageIds.length) return fail(tr('A selected photo is no longer in the gallery.', '所选图片已不在商品图库中。'));

  try {
    await saveStyle(env.DB, product.id, styleId, {
      label, price, stock, initialStock, position, images, description: description || null,
      active: form.get('active') === '1' ? 1 : 0,
    });
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed: product_variants.product_id, product_variants.label')) {
      return fail(tr('A Style with this name already exists.', '已有同名款式。'));
    }
    if (String(error).includes('NOT NULL constraint failed: product_variants.stock')) {
      return fail(tr('Stock changed while you were editing. Review the current quantity and save again.',
        '编辑期间库存已变更。请核对当前数量后重新保存。'));
    }
    throw error;
  }
  const cache = await invalidateCacheTags([CACHE_TAG.catalog, CACHE_TAG.shell, CACHE_TAG.product(productId)]);
  return back(cache.status === 'failed' ? '?warn=cache-not-refreshed' : '');
};
