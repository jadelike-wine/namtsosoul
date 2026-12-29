import { parsePublicId } from '../ids/publicId';

/** Upper bound for the editorial blurb shown in category navigation. */
export const CATEGORY_DESCRIPTION_MAX = 500;
/** Category names render in nav/dropdowns; bound them like menu labels. */
export const CATEGORY_NAME_MAX = 120;
/** A media image_key is a short R2 object key; this only blocks abuse. */
const MAX_CATEGORY_IMAGE_KEY = 512;

/** Parsed category form fields (slug + parent resolved by the endpoint). */
export interface ParsedCategoryForm {
  name: string;
  slugInput: string;
  /** cat_ public ID from the parent selector; resolved to a row id at the boundary. */
  parentPublicId: string | null;
  /** Optional media-owned R2 key; existence is guarded when the row is written. */
  imageKey: string | null;
  description: string | null;
}

export function parseCategoryForm(
  form: FormData,
): { data: ParsedCategoryForm } | { error: string } {
  const name = String(form.get('name') ?? '').trim();
  if (!name) return { error: 'Name is required.' };
  if (name.length > CATEGORY_NAME_MAX) {
    return { error: `Category name must be ${CATEGORY_NAME_MAX} characters or fewer.` };
  }

  const slugInput = String(form.get('slug') ?? '').trim();

  // The selector submits cat_ public IDs; numeric ids are not accepted.
  const parentRaw = String(form.get('parent_id') ?? '').trim();
  let parentPublicId: string | null = null;
  if (parentRaw) {
    parentPublicId = parsePublicId(parentRaw, 'category');
    if (!parentPublicId) return { error: 'Invalid parent category.' };
  }

  let imageKey = String(form.get('image_key') ?? '').trim() || null;
  // The no-JavaScript removal path. A checked box wins over the hidden key the
  // picker left behind; otherwise the stored image would survive removal.
  if (form.get('remove_image') != null) imageKey = null;
  if (
    imageKey &&
    (imageKey.length > MAX_CATEGORY_IMAGE_KEY || /[\u0000-\u001f\u007f]/.test(imageKey))
  ) {
    return { error: 'Invalid category image.' };
  }

  const descriptionValue = String(form.get('description') ?? '').trim();
  if (descriptionValue.length > CATEGORY_DESCRIPTION_MAX) {
    return {
      error: `Category description must be ${CATEGORY_DESCRIPTION_MAX} characters or fewer.`,
    };
  }

  return {
    data: {
      name,
      slugInput,
      parentPublicId,
      imageKey,
      description: descriptionValue || null,
    },
  };
}
