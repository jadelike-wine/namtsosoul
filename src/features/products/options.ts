import type { ProductVariant } from './variants';
import { parsePublicId } from '../ids/publicId';

export interface ProductOptions {
  /** Includes disabled Styles so an all-disabled product stays unavailable. */
  styles: ProductVariant[];
  variants: ProductVariant[];
}

export function splitProductOptions(rows: ProductVariant[]): ProductOptions {
  return {
    styles: rows.filter((row) => row.is_style === 1),
    variants: rows.filter((row) => row.is_style !== 1 && row.active === 1),
  };
}

export function selectProductOptions(options: ProductOptions, styleId: unknown, variantId: unknown) {
  const wantedStyle = parsePublicId(styleId, 'variant');
  const wantedVariant = parsePublicId(variantId, 'variant');
  const style = (wantedStyle && options.styles.find((row) => row.public_id === wantedStyle && row.active === 1)) || null;
  const variant = (wantedVariant && options.variants.find((row) => row.public_id === wantedVariant)) || null;
  if (options.styles.length ? !style : styleId != null && styleId !== '') return { error: 'style' } as const;
  if (options.variants.length ? !variant : !!style && variantId != null && variantId !== '') {
    return { error: 'variant' } as const;
  }
  return { style, variant, stockOption: style ?? variant };
}

/** The stock ID and the independent size ID travel together through settlement. */
export function checkoutOptionIds(style: ProductVariant | null, variant: ProductVariant | null) {
  const stockOption = style ?? variant;
  return {
    variantId: stockOption?.id ?? null,
    stockShared: stockOption?.stock_shared === 1,
    ...(style ? { sizeVariantId: variant?.id ?? null } : {}),
  };
}

/** Preserve valid option selections on a product-page validation redirect. */
export function productSelectionHref(slug: string, style: unknown, variant: unknown, error?: string) {
  const params = new URLSearchParams();
  const styleId = parsePublicId(style, 'variant');
  const variantId = parsePublicId(variant, 'variant');
  if (styleId) params.set('style', styleId);
  if (styleId && variantId) params.set('size', variantId);
  if (error) params.set('error', error);
  return `/products/${slug}${params.size ? `?${params}` : ''}`;
}
