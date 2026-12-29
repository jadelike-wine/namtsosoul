import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  addMenuItem,
  moveMenuItem,
  reorderMenuItems,
  removeMenuItem,
  setMenuItemLabel,
  normalizeLabel,
  isLabelTooLong,
  MAX_MENU_LABEL,
  isMenuLocation,
  isMenuTargetType,
  isSingleton,
  getMenuItemIdByPublicId,
  getMenuItemPlacement,
  menuItemIdsByPublicId,
  MENU_CAPS,
  type MenuTargetType,
} from '../../../features/navigation/db';
import { getPageByPublicId } from '../../../features/pages/db';
import { getProductByPublicId } from '../../../features/products/db';
import { getCategoryByPublicId } from '../../../features/categories/db';
import { parsePublicId } from '../../../features/ids/publicId';
import { CACHE_TAG } from '../../../features/cache/tags';
import { invalidateCacheTags } from '../../../features/cache/purge';
import { withAdminWarnings, type AdminWarningCode } from '../../../features/admin/notices';
import { localeFromCookie, localized } from '../../../features/i18n/locale';

export const prerender = false;

/** Pick the request's message language; see features/i18n/locale. */
type Tr = (en: string, zh: string) => string;

/** header/footer as the admin's own menu picker names them. */
const locationLabel = (location: string, tr: Tr) =>
  tr(location, location === 'header' ? '页眉' : '页脚');

const FAILURE_MESSAGES = {
  full: (location: string, tr: Tr) => {
    const caps = MENU_CAPS[location as 'header' | 'footer'];
    return tr(
      `The ${location} menu is full (${caps} items). Remove one first.`,
      `${locationLabel(location, tr)}菜单已满（最多 ${caps} 项），请先移除一项。`,
    );
  },
  duplicate: (location: string, what: string, tr: Tr) =>
    tr(
      `${what} is already in the ${location} menu.`,
      `${what}已在${locationLabel(location, tr)}菜单中。`,
    ),
  unavailable: (tr: Tr) =>
    tr(
      'That page, product, or category is no longer available.',
      '该页面、商品或分类已不可用。',
    ),
  parent: (tr: Tr) =>
    tr(
      'Choose a top-level item in the same menu that can hold a dropdown.',
      '请选择同一菜单中可容纳下拉项的顶级项目。',
    ),
  childType: (tr: Tr) =>
    tr(
      'Dropdown items can only link to a category.',
      '下拉项只能链接到分类。',
    ),
};

/**
 * Resolve a submitted target public ID (page_/prod_/cat_) to the internal row
 * id. Resolution happens once, here at the boundary; the guarded insert keeps
 * re-checking availability with integer ids. Numeric ids are never accepted.
 */
async function resolveTargetId(
  targetType: MenuTargetType,
  raw: unknown,
): Promise<number | null> {
  if (targetType === 'page') {
    const publicId = parsePublicId(raw, 'page');
    return publicId ? ((await getPageByPublicId(env.DB, publicId))?.id ?? null) : null;
  }
  if (targetType === 'product') {
    const publicId = parsePublicId(raw, 'product');
    return publicId ? ((await getProductByPublicId(env.DB, publicId))?.id ?? null) : null;
  }
  if (targetType === 'category') {
    const publicId = parsePublicId(raw, 'category');
    return publicId ? ((await getCategoryByPublicId(env.DB, publicId))?.id ?? null) : null;
  }
  return null;
}

// POST /api/admin/navigation — manage the header and footer menus.
// Items are addressed by their nav_ public IDs; targets by page_/prod_/cat_.
//   _action=add     → append an item to a menu
//   _action=move    → swap an item with its neighbour (direction=up|down)
//   _action=reorder → set the whole order of one menu (drag-and-drop)
//   _action=remove  → delete an item
//   _action=label   → set or clear the label override
export const POST: APIRoute = async ({ request, redirect, cookies }) => {
  const form = await request.formData();
  const action = String(form.get('_action'));
  // Every message below is flashed back to the merchant (in the redirect, or as
  // the text/plain body the fetch handler shows), so it is composed here rather
  // than in a template — pick the language now, the same request.
  const tr: Tr = (en, zh) => localized(localeFromCookie(cookies.get('locale')?.value), en, zh);

  /**
   * Redirect back to the page the merchant was on, in the state they left it.
   *
   * Adding several items to the footer is the normal case, and a bare redirect
   * reset the "Add to" selector to Header every time — so the second and third
   * add silently went to the wrong menu unless the merchant re-picked it.
   *
   * The submitted form wins for the fields it carries (the merchant may have
   * changed the type or destination without reloading); the referer supplies the
   * rest, so row actions like move/remove keep the picker where it was without
   * every row form having to carry hidden copies of it.
   */
  // The Up/Down buttons post via fetch when JS is available, purely to skip the
  // page reload. A 303 there would make fetch follow the redirect and download
  // the whole admin page for every click, so answer those with no body at all.
  // Same handler, same guarantees — only the response shape differs.
  const wantsNoContent = request.headers.get('x-partial') === '1';

  const back = (msg?: string, warn?: AdminWarningCode) => {
    if (wantsNoContent) {
      return msg
        ? new Response(msg, { status: 400, headers: { 'content-type': 'text/plain' } })
        : new Response(null, { status: 204 });
    }
    const params = new URLSearchParams();
    const referer = request.headers.get('referer');
    if (referer) {
      try {
        const prev = new URL(referer).searchParams;
        for (const key of ['location', 'target_type', 'q']) {
          const value = prev.get(key);
          if (value) params.set(key, value);
        }
      } catch {
        // Malformed referer — fall back to whatever the form supplied.
      }
    }
    for (const key of ['location', 'target_type']) {
      const value = form.get(key);
      if (typeof value === 'string' && value !== '') params.set(key, value);
    }
    if (msg) params.set('error', msg);
    else params.set('saved', '1');
    return redirect(withAdminWarnings(`/admin/navigation?${params}`, warn ? [warn] : []), 303);
  };
  const labelTooLong = () =>
    back(
      tr(
        `Menu labels are limited to ${MAX_MENU_LABEL} characters. Shorten it and save again — nothing was saved.`,
        `菜单标签最多 ${MAX_MENU_LABEL} 个字符，请缩短后重新保存（本次未保存）。`,
      ),
    );
  const saved = async () => {
    // The menu rows are written by now, so the purge reports instead of throwing;
    // a cache miss becomes a warning on the page the merchant lands on.
    const cache = await invalidateCacheTags([CACHE_TAG.shell]);
    return back(undefined, cache.status === 'failed' ? 'cache-not-refreshed' : undefined);
  };

  if (action === 'add') {
    let location = form.get('location');
    const submittedType = form.get('target_type');
    if (!isMenuTargetType(submittedType)) return new Response(localized(localeFromCookie(cookies.get('locale')?.value), 'Invalid target type', '目标类型无效'), { status: 400 });

    // Singletons carry no target; the rest submit a public ID that must resolve.
    let targetId: number | null = null;
    let parentId: number | null = null;
    const rawParent = form.get('parent_id');
    if (typeof rawParent === 'string' && rawParent.trim() !== '') {
      const parentPublicId = parsePublicId(rawParent, 'navItem');
      parentId = parentPublicId ? await getMenuItemIdByPublicId(env.DB, parentPublicId) : null;
      if (parentId === null) return back(tr('Choose a valid parent menu item.', '请选择有效的父菜单项。'));
      // A child belongs to its parent's menu: "Add to" is not a free choice for it.
      const placement = await getMenuItemPlacement(env.DB, parentId);
      if (placement) location = placement.location;
    }
    if (!isMenuLocation(location)) return new Response(localized(localeFromCookie(cookies.get('locale')?.value), 'Invalid location', '位置无效'), { status: 400 });

    // Dropdown children are always categories and come from the indented
    // picker; the chosen parent is what makes the row a child, so the
    // top-level target_type/pickers are ignored in that mode.
    const targetType: MenuTargetType = parentId !== null ? 'category' : submittedType;
    if (parentId !== null) {
      targetId = await resolveTargetId('category', form.get('child_category'));
      if (targetId === null) return back(tr('Choose a category for the dropdown item.', '请为下拉项选择一个分类。'));
    } else if (!isSingleton(targetType)) {
      // The admin form renders one picker per type and hides all but the chosen
      // one — hidden controls still submit, so the field is namespaced and only
      // the one matching target_type is read. `target_id` stays accepted so a
      // direct API caller does not have to know that detail.
      const raw = form.get(`target_id_${targetType}`) ?? form.get('target_id');
      targetId = await resolveTargetId(targetType, raw);
      if (targetId === null) return back(tr('Choose a target first.', '请先选择目标。'));
    }

    if (isLabelTooLong(form.get('label'))) return labelTooLong();
    const result = await addMenuItem(env.DB, {
      location,
      targetType,
      targetId,
      label: normalizeLabel(form.get('label')),
      parentId,
    });
    if (result.ok) return saved();

    const what = targetType === 'home' ? tr('Home', '首页') : tr('Catalog', '商店');
    return back(
      result.reason === 'full'
        ? FAILURE_MESSAGES.full(location, tr)
        : result.reason === 'duplicate'
          ? FAILURE_MESSAGES.duplicate(location, what, tr)
          : result.reason === 'parent'
            ? FAILURE_MESSAGES.parent(tr)
            : result.reason === 'child-type'
              ? FAILURE_MESSAGES.childType(tr)
              : FAILURE_MESSAGES.unavailable(tr),
    );
  }

  // Drag-and-drop sends the whole order for one menu, as nav_ public IDs.
  // Resolved through one location-scoped map, so ids from the other menu (or
  // a tampered payload) simply drop out and fail the permutation check below.
  if (action === 'reorder') {
    const location = form.get('location');
    if (!isMenuLocation(location)) return new Response(localized(localeFromCookie(cookies.get('locale')?.value), 'Invalid location', '位置无效'), { status: 400 });
    const byPublicId = await menuItemIdsByPublicId(env.DB, location);
    const ids = form
      .getAll('order')
      .map((v) => parsePublicId(v, 'navItem'))
      .map((pid) => (pid ? byPublicId.get(pid) : undefined))
      .filter((n): n is number => n !== undefined)
      .slice(0, MENU_CAPS[location]);
    // Rejected rather than partially applied: a list that is not a complete,
    // duplicate-free permutation of this menu would leave rows sharing a
    // position. The client reloads on a non-OK response, so the merchant sees
    // the real order rather than an optimistic one.
    const applied = await reorderMenuItems(env.DB, location, ids);
    if (!applied) {
      return back(
        tr(
          'That reorder did not match the menu. Reloading.',
          '该排序与当前菜单不匹配，正在重新加载。',
        ),
      );
    }
    return saved();
  }

  // Row actions address the item by its nav_ public ID.
  const itemPublicId = parsePublicId(form.get('id'), 'navItem');
  const id = itemPublicId ? await getMenuItemIdByPublicId(env.DB, itemPublicId) : null;
  if (id === null) return new Response(localized(localeFromCookie(cookies.get('locale')?.value), 'Invalid id', 'ID 无效'), { status: 400 });

  if (action === 'move') {
    await moveMenuItem(env.DB, id, form.get('direction') === 'up' ? 'up' : 'down');
    return saved();
  }

  if (action === 'remove') {
    await removeMenuItem(env.DB, id);
    return saved();
  }

  if (action === 'label') {
    if (isLabelTooLong(form.get('label'))) return labelTooLong();
    await setMenuItemLabel(env.DB, id, normalizeLabel(form.get('label')));
    return saved();
  }

  return back(tr('Unknown action.', '未知操作。'));
};
