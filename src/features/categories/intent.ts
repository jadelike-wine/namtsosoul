import type { Category } from './db';
import { rootCategory } from './db.ts';

/**
 * Compare a configured value or a category attribute ignoring case and
 * repeated whitespace, so "blessings by intention" matches the category name
 * exactly as a hand-typed setting does.
 */
function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * The categories, out of `assigned`, whose top-level ancestor is the store's
 * "intent" root — a top-level category named (or slugged) `intentRoot`, e.g.
 * "Blessings by Intention". Its descendants are the intent taxonomy ("Wealth",
 * "Protection", …), which the product page shows as its own chip group instead
 * of mixing them with material tags.
 *
 * `categoryTree` is the full category list (one listCategories read) needed to
 * walk from an assigned category up to its root. Pure: no D1 read happens here.
 * A blank root disables the grouping. An assigned category missing from the
 * tree is looked up in `assigned` itself, so callers with only the product's
 * categories still get an answer for a self-contained hierarchy.
 */
/** True when this top-level category is the configured intent root itself. */
export function isIntentRootCategory(
  category: Category,
  intentRoot: string | null | undefined,
): boolean {
  const wanted = intentRoot ? normalizeKey(intentRoot) : '';
  return (
    wanted !== '' &&
    category.parent_id === null &&
    (normalizeKey(category.name) === wanted || normalizeKey(category.slug) === wanted)
  );
}

export function intentCategories(
  categoryTree: Category[],
  assigned: Category[],
  intentRoot: string | null | undefined,
): Category[] {
  const wanted = intentRoot ? normalizeKey(intentRoot) : '';
  if (!wanted || assigned.length === 0) return [];
  const tree = categoryTree.length > 0 ? categoryTree : assigned;
  const matches = (root: Category) =>
    normalizeKey(root.name) === wanted || normalizeKey(root.slug) === wanted;
  return assigned.filter((category) => {
    const root = rootCategory(tree, category.id) ?? rootCategory(assigned, category.id);
    return root !== null && matches(root);
  });
}
