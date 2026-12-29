import type { D1Database } from '@cloudflare/workers-types';
import type { Product } from '../products/db';
import { withPublicId } from '../ids/publicId.ts';

export interface Category {
  id: number;
  name: string;
  slug: string;
  parent_id: number | null;
  public_id: string | null;
  size_template?: string | null;
  /** Media-owned R2 key for the category's editorial hero; null = none. */
  image_key: string | null;
  /** Short editorial copy shown with the category, or null. */
  description: string | null;
  /** Number of active products in this category or any descendant category. */
  product_count?: number;
  created_at: string;
}

export interface CategoryNode extends Category {
  depth: number;
  children: CategoryNode[];
}

/** A depth-tagged flat row, for indented <select> options / checkboxes. */
export interface CategoryOption {
  id: number;
  public_id: string | null;
  name: string;
  slug: string;
  depth: number;
  /** Active products in the whole subtree (storefront count), when loaded. */
  product_count?: number;
}

export interface CategoryFields {
  name: string;
  slug: string;
  parent_id: number | null;
  size_template?: string | null;
  image_key: string | null;
  description: string | null;
}

/**
 * The category list behind the admin, storefront navigation, and the
 * middleware's batched shell read. Kept as one constant so the read shape
 * cannot drift between its callers.
 */
/**
 * Category rows used by the storefront carry the active-product count for the
 * whole subtree. A parent therefore stays visible when only one of its child
 * categories has products, while empty branches can disappear without a
 * second query per category.
 */
export const CATEGORIES_SQL = `
WITH RECURSIVE descendants(ancestor_id, descendant_id) AS (
  SELECT id, id FROM categories
  UNION ALL
  SELECT d.ancestor_id, c.id
    FROM descendants d
    JOIN categories c ON c.parent_id = d.descendant_id
)
SELECT c.*, COUNT(DISTINCT p.id) AS product_count
  FROM categories c
  LEFT JOIN descendants d ON d.ancestor_id = c.id
  LEFT JOIN product_categories pc ON pc.category_id = d.descendant_id
  LEFT JOIN products p ON p.id = pc.product_id AND p.active = 1
 GROUP BY c.id
 ORDER BY c.name`;

export async function listCategories(db: D1Database): Promise<Category[]> {
  const { results } = await db.prepare(CATEGORIES_SQL).all<Category>();
  return results ?? [];
}

/** A category is storefront-visible when its subtree has an active product. */
export function categoryHasProducts(category: Pick<Category, 'product_count'>): boolean {
  // Hand-built presentation fixtures and non-storefront callers may not carry
  // the optional aggregate. Only an explicit zero is evidence of an empty
  // category; the database-backed storefront always supplies the count.
  return category.product_count == null || category.product_count > 0;
}

/** Keep only categories that can lead a shopper to at least one product. */
export function categoriesWithProducts(categories: Category[]): Category[] {
  return categories.filter(categoryHasProducts);
}

export async function getCategory(db: D1Database, id: number): Promise<Category | null> {
  return db.prepare('SELECT * FROM categories WHERE id = ?').bind(id).first<Category>();
}

export async function getCategoryBySlug(db: D1Database, slug: string): Promise<Category | null> {
  return db.prepare('SELECT * FROM categories WHERE slug = ?').bind(slug).first<Category>();
}

/** Category by its prefixed public ID (boundary resolution; null if missing). */
export async function getCategoryByPublicId(
  db: D1Database,
  publicId: string,
): Promise<Category | null> {
  return db.prepare('SELECT * FROM categories WHERE public_id = ?').bind(publicId).first<Category>();
}

/** Categories for many public IDs in one boundary-resolution read. */
export async function getCategoriesByPublicIds(
  db: D1Database,
  publicIds: string[],
): Promise<Category[]> {
  if (publicIds.length === 0) return [];
  const placeholders = publicIds.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM categories WHERE public_id IN (${placeholders})`)
    .bind(...publicIds)
    .all<Category>();
  return results ?? [];
}

/**
 * Insert a category, guarding the media association in the same statement.
 * A non-null `image_key` must still exist in `media`; null means no image.
 * Returns null when that guard refused (the caller reports the stale picker).
 */
export async function createCategory(
  db: D1Database,
  c: CategoryFields,
): Promise<number | null> {
  return withPublicId('category', async (publicId) => {
    const row = await db
      .prepare(
        `INSERT INTO categories
           (name, slug, parent_id, public_id, size_template, image_key, description)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
          WHERE ?6 IS NULL OR EXISTS (SELECT 1 FROM media WHERE image_key = ?6)
         RETURNING id`,
      )
      .bind(
        c.name,
        c.slug,
        c.parent_id,
        publicId,
        c.size_template ?? null,
        c.image_key,
        c.description,
      )
      .first<{ id: number }>();
    return row?.id ?? null;
  });
}

/**
 * Replace the editable category fields. Like create, the image association is
 * claimed in the same guarded statement so a concurrently deleted media row
 * cannot leave a dangling key. Returns false when that guard refused.
 */
export async function updateCategory(
  db: D1Database,
  id: number,
  c: CategoryFields,
): Promise<boolean> {
  const row = await db
    .prepare(
      `UPDATE categories
          SET name = ?1, slug = ?2, parent_id = ?3, size_template = ?4,
              image_key = ?5, description = ?6
        WHERE id = ?7
          AND (?5 IS NULL OR EXISTS (SELECT 1 FROM media WHERE image_key = ?5))
        RETURNING id`,
    )
    .bind(
      c.name,
      c.slug,
      c.parent_id,
      c.size_template ?? null,
      c.image_key,
      c.description,
      id,
    )
    .first<{ id: number }>();
  return row != null;
}

/**
 * Delete a category: reparent its direct children to its own parent (so the tree
 * stays connected), drop its product links, then remove it. FKs aren't enforced
 * on D1, so cleanup is explicit.
 */
export async function deleteCategory(db: D1Database, id: number): Promise<void> {
  const cat = await getCategory(db, id);
  if (!cat) return;
  // The row itself records the hero association, so deleting it releases that
  // usage without touching the R2 object. Only the media API may delete files.
  await db.batch([
    db.prepare('UPDATE categories SET parent_id = ? WHERE parent_id = ?').bind(cat.parent_id, id),
    db.prepare('DELETE FROM product_categories WHERE category_id = ?').bind(id),
    db.prepare('DELETE FROM categories WHERE id = ?').bind(id),
  ]);
}

/** All descendant ids of a category, including itself (recursive CTE). */
export async function descendantIds(db: D1Database, id: number): Promise<number[]> {
  const { results } = await db
    .prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT id FROM categories WHERE id = ?1
         UNION ALL
         SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id
       )
       SELECT id FROM sub`,
    )
    .bind(id)
    .all<{ id: number }>();
  return (results ?? []).map((r) => r.id);
}

/** Ancestor chain from root down to the category itself (for breadcrumbs). */
export async function ancestors(db: D1Database, id: number): Promise<Category[]> {
  const { results } = await db
    .prepare(
      `WITH RECURSIVE up(id, name, slug, parent_id, created_at, image_key, description, depth) AS (
         SELECT id, name, slug, parent_id, created_at, image_key, description, 0
           FROM categories WHERE id = ?1
         UNION ALL
         SELECT c.id, c.name, c.slug, c.parent_id, c.created_at, c.image_key, c.description,
                up.depth + 1
         FROM categories c JOIN up ON c.id = up.parent_id
       )
       SELECT id, name, slug, parent_id, created_at, image_key, description
         FROM up ORDER BY depth DESC`,
    )
    .bind(id)
    .all<Category>();
  return results ?? [];
}

/** Direct product count per category id (products tagged with that category). */
export async function productCounts(db: D1Database): Promise<Map<number, number>> {
  const { results } = await db
    .prepare('SELECT category_id, COUNT(*) AS n FROM product_categories GROUP BY category_id')
    .all<{ category_id: number; n: number }>();
  const counts = new Map<number, number>();
  for (const r of results ?? []) counts.set(r.category_id, r.n);
  return counts;
}

/** Categories assigned to a product. */
export async function categoriesForProduct(db: D1Database, productId: number): Promise<Category[]> {
  const { results } = await db
    .prepare(
      `SELECT c.* FROM categories c
       JOIN product_categories pc ON pc.category_id = c.id
       WHERE pc.product_id = ? ORDER BY c.name`,
    )
    .bind(productId)
    .all<Category>();
  return results ?? [];
}

/** Categories for many products in one D1 query, keyed by product id. */
export async function categoriesForProducts(
  db: D1Database,
  productIds: number[],
): Promise<Map<number, Category[]>> {
  const ids = [...new Set(productIds.filter(Number.isInteger))];
  const byProduct = new Map<number, Category[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return byProduct;

  const placeholders = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT pc.product_id,
              c.id, c.name, c.slug, c.parent_id, c.public_id, c.size_template,
              c.image_key, c.description, c.created_at
         FROM product_categories pc
         JOIN categories c ON c.id = pc.category_id
        WHERE pc.product_id IN (${placeholders})
        ORDER BY pc.product_id, c.name`,
    )
    .bind(...ids)
    .all<Category & { product_id: number }>();

  for (const { product_id, ...category } of results ?? []) {
    byProduct.get(product_id)?.push(category);
  }
  return byProduct;
}

/** Active products sharing a category with the given product (excludes itself). */
export async function relatedProducts(
  db: D1Database,
  productId: number,
  limit = 4,
): Promise<Product[]> {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT p.* FROM products p
         JOIN product_categories pc ON pc.product_id = p.id
        WHERE pc.category_id IN (
                SELECT category_id FROM product_categories WHERE product_id = ?1
              )
          AND p.id != ?1 AND p.active = 1
        ORDER BY p.created_at DESC
        LIMIT ?2`,
    )
    .bind(productId, limit)
    .all<Product>();
  return results ?? [];
}

/**
 * Active products sharing ≥1 category with any of `productIds`, excluding those
 * ids themselves — used to top up a sparse search-results grid with on-topic
 * items. Newest first. Returns [] when there are no source ids or the limit ≤ 0.
 */
export async function productsInSharedCategories(
  db: D1Database,
  productIds: number[],
  limit: number,
): Promise<Product[]> {
  if (productIds.length === 0 || limit <= 0) return [];
  const ph = productIds.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT DISTINCT p.* FROM products p
         JOIN product_categories pc ON pc.product_id = p.id
        WHERE pc.category_id IN (
                SELECT category_id FROM product_categories WHERE product_id IN (${ph})
              )
          AND p.id NOT IN (${ph})
          AND p.active = 1
        ORDER BY p.created_at DESC
        LIMIT ?`,
    )
    .bind(...productIds, ...productIds, limit)
    .all<Product>();
  return results ?? [];
}

/** Replace a product's category links with the given set. */
export async function setProductCategories(
  db: D1Database,
  productId: number,
  categoryIds: number[],
): Promise<void> {
  const stmts = [
    db.prepare('DELETE FROM product_categories WHERE product_id = ?').bind(productId),
    ...categoryIds.map((cid) =>
      db
        .prepare(
          'INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)',
        )
        .bind(productId, cid),
    ),
  ];
  await db.batch(stmts);
}

/** A page of active products in a category, including descendant categories. */
export async function productsInCategory(
  db: D1Database,
  categoryId: number,
  limit: number,
  offset = 0,
  orderBy = 'created_at DESC',
): Promise<Product[]> {
  const { results } = await db
    .prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT id FROM categories WHERE id = ?1
         UNION ALL
         SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id
       )
       SELECT DISTINCT p.* FROM products p
       JOIN product_categories pc ON pc.product_id = p.id
       WHERE pc.category_id IN (SELECT id FROM sub) AND p.active = 1
       ORDER BY ${orderBy}
       LIMIT ?2 OFFSET ?3`,
    )
    .bind(categoryId, limit, offset)
    .all<Product>();
  return results ?? [];
}

/** Total active products in a category + its descendants (for pagination). */
export async function countProductsInCategory(
  db: D1Database,
  categoryId: number,
): Promise<number> {
  const row = await db
    .prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT id FROM categories WHERE id = ?1
         UNION ALL
         SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id
       )
       SELECT COUNT(DISTINCT p.id) AS n FROM products p
       JOIN product_categories pc ON pc.product_id = p.id
       WHERE pc.category_id IN (SELECT id FROM sub) AND p.active = 1`,
    )
    .bind(categoryId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Direct children of a category (or top-level when parentId is null). */
export function childrenOf(cats: Category[], parentId: number | null): Category[] {
  return cats
    .filter((c) => c.parent_id === parentId)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Build a nested tree from the flat list. */
export function buildTree(cats: Category[]): CategoryNode[] {
  const byId = new Map<number, CategoryNode>();
  cats.forEach((c) => byId.set(c.id, { ...c, depth: 0, children: [] }));
  const roots: CategoryNode[] = [];
  for (const node of byId.values()) {
    if (node.parent_id != null && byId.has(node.parent_id)) {
      byId.get(node.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const sortRec = (nodes: CategoryNode[], depth: number) => {
    nodes.sort((a, b) => a.name.localeCompare(b.name));
    for (const n of nodes) {
      n.depth = depth;
      sortRec(n.children, depth + 1);
    }
  };
  sortRec(roots, 0);
  return roots;
}

/**
 * Ancestor chain from root down to the category itself, derived from an
 * already-loaded tree — the in-memory twin of `ancestors()`, so a route
 * holding the middleware tree pays no extra query for breadcrumbs. A cycle
 * or dangling parent stops the walk instead of looping or dropping rows.
 */
export function ancestorTrail(cats: Category[], id: number): Category[] {
  const byId = new Map(cats.map((c) => [c.id, c]));
  const trail: Category[] = [];
  const seen = new Set<number>();
  let current = byId.get(id);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    trail.unshift(current);
    current = current.parent_id != null ? byId.get(current.parent_id) : undefined;
  }
  return trail;
}

/**
 * The topmost ancestor of a category (the category itself when it has no
 * parent). Null only when the id is not in the list. A cycle stops at the last
 * reachable row instead of looping forever — bad data must not hang a render.
 */
export function rootCategory(cats: Category[], id: number): Category | null {
  const byId = new Map(cats.map((c) => [c.id, c]));
  let current = byId.get(id);
  if (!current) return null;
  const seen = new Set<number>();
  while (current.parent_id != null && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = byId.get(current.parent_id);
    if (!parent) break;
    current = parent;
  }
  return current;
}

/**
 * How many levels below its top-level ancestor a category sits (the root is 0).
 * Missing ids return -1. A cycle stops climbing, mirroring rootCategory.
 */
export function categoryDepth(cats: Category[], id: number): number {
  const byId = new Map(cats.map((c) => [c.id, c]));
  let current = byId.get(id);
  if (!current) return -1;
  let depth = 0;
  const seen = new Set<number>();
  while (current.parent_id != null && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = byId.get(current.parent_id);
    if (!parent) break;
    current = parent;
    depth += 1;
  }
  return depth;
}

/**
 * The category names a product card shows: at most `limit`, most specific
 * first — leaves before parents, then deeper before shallower. A product
 * assigned only broad categories still shows those. Names are deduplicated
 * case-insensitively so one category linked twice cannot double a chip.
 */
export function cardCategoryNames(
  assigned: Category[],
  all: Category[],
  limit = 2,
): string[] {
  const max = Math.floor(limit);
  if (!(max > 0) || assigned.length === 0) return [];
  const tree = all.length > 0 ? all : assigned;
  const parents = new Set<number>();
  for (const c of tree) if (c.parent_id != null) parents.add(c.parent_id);
  const ranked = assigned
    .map((category) => ({
      name: category.name.trim(),
      leaf: parents.has(category.id) ? 0 : 1,
      depth: categoryDepth(tree, category.id),
    }))
    .filter((entry) => entry.name !== '')
    .sort((a, b) => b.leaf - a.leaf || b.depth - a.depth || a.name.localeCompare(b.name));
  const names: string[] = [];
  const seen = new Set<string>();
  for (const { name } of ranked) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
    if (names.length >= max) break;
  }
  return names;
}

/** Flatten a tree to depth-tagged options (pre-order) for selects/checkboxes. */
export function flattenTree(nodes: CategoryNode[]): CategoryOption[] {
  const out: CategoryOption[] = [];
  const walk = (ns: CategoryNode[]) => {
    for (const n of ns) {
      out.push({
        id: n.id,
        public_id: n.public_id,
        name: n.name,
        slug: n.slug,
        depth: n.depth,
        product_count: n.product_count,
      });
      walk(n.children);
    }
  };
  walk(nodes);
  return out;
}
