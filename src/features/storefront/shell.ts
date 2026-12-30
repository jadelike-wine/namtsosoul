import type { Locale } from '../i18n/locale';
import type { MenuItem } from '../navigation/db';
import { categoryHasProducts, type Category } from '../categories/db';
import { rootCategory } from '../categories/db';
import { mediaUrl } from '../media/url';
import type {
  StorefrontLink,
  StorefrontNavColumn,
  StorefrontNavDropdown,
  StorefrontShellModel,
} from './models';

/**
 * Builds the header/footer model.
 *
 * Pure by construction: everything it needs is passed in, already loaded. The
 * shell renders on every document route including checkout and the pay page, so
 * adding a query here would put a database round trip on the critical path of
 * the routes least able to afford one. Settings and menus arrive from the single
 * batched read middleware already performs.
 */
export interface ShellInput {
  storeName: string;
  /** Interface language for the request; defaults to English without request state. */
  locale?: Locale;
  /** Current path + query for the language picker. Defaults to the home page. */
  returnTo?: string;
  /** Header logo object key, or null for the text fallback. */
  logoImageKey: string | null;
  /** config.images.baseUrl — empty string keeps `/images/...` delivery. */
  imageBaseUrl: string;
  /** Empty message means "no announcement"; the message is its own switch. */
  announcement: string;
  /** Already validated upstream. Empty string renders the text unlinked. */
  announcementHref: string;
  /** Menu items, already filtered to the publishable ones. */
  headerItems: MenuItem[];
  footerItems: MenuItem[];
  /**
   * Category rows from the same batched read as the menus. Used to group a
   * dropdown's children under their root category and to resolve the optional
   * editorial card. Absent only for callers with no database (tests/templates),
   * where each child falls back to a column of its own.
   */
  categories?: Category[];
  /** Current search term, normalized, or '' when not on the search route. */
  searchQuery: string;
  cartEnabled: boolean;
  /** Initial cart item count from the script-readable `cart_n` mirror cookie.
   *  Optional so model builders written before the badge exist keep working;
   *  absent means 0 (badge hidden). */
  cartCount?: number;
  accountsEnabled: boolean;
  /** Store currency ISO code for the footer price disclosure. */
  currency?: string;
  /** Resolved customer-facing support address for the footer contact. */
  supportEmail?: string;
}

/**
 * Build the default category navigation from the product-backed category tree.
 *
 * A merchant-created header menu still wins in `buildShellModel`, but a fresh
 * store should not require a second navigation setup step before its categories
 * are discoverable. `CATEGORIES_SQL` supplies subtree counts, so a root remains
 * visible when only one of its descendants has an active product, while empty
 * branches disappear automatically.
 */
export function categoryNavigation(categories: Category[]): StorefrontLink[] {
  const visible = categories.filter(
    (category) =>
      categoryHasProducts(category) &&
      category.name.trim() !== '' &&
      category.slug.trim() !== '',
  );
  const byId = new Map(visible.map((category) => [category.id, category]));
  const roots = visible
    .filter((category) => category.parent_id == null || !byId.has(category.parent_id))
    .sort((a, b) => a.name.localeCompare(b.name));

  return roots.map((root) => {
    const children = visible
      .filter((category) => category.parent_id === root.id)
      .sort((a, b) => a.name.localeCompare(b.name));
    const link: StorefrontLink = {
      text: root.name,
      href: `/categories/${root.slug}`,
    };

    if (children.length > 0) {
      link.dropdown = {
        columns: [
          {
            title: root.name,
            links: children.map((child) => ({
              text: child.name,
              href: `/categories/${child.slug}`,
            })),
          },
        ],
        feature: null,
      };
    }
    return link;
  });
}

/**
 * Build the mega-menu data for a top-level item, or null when it has no visible
 * children. Columns are ordered by the first child that belongs to each root;
 * links keep the merchant's order. The editorial card is the item's own
 * category, and only when that category has a hero image — the block is an
 * optional enhancement, so a category without image_key renders no card.
 */
function toDropdown(
  item: MenuItem,
  categories: Category[],
  imageBaseUrl: string,
): StorefrontNavDropdown | null {
  const children = item.children ?? [];
  if (children.length === 0) return null;

  const byId = new Map(categories.map((c) => [c.id, c]));
  const columns = new Map<string | number, StorefrontNavColumn>();
  for (const child of children) {
    // Children are categories by contract; a stray row is ignored rather than
    // published as a link the admin never meant to put in a dropdown.
    if (child.targetType !== 'category') continue;
    const own = child.targetId != null ? byId.get(child.targetId) : undefined;
    const root = own ? (rootCategory(categories, own.id) ?? own) : undefined;
    const key = root?.id ?? `child:${child.id}`;
    const existing = columns.get(key);
    if (existing) {
      existing.links.push({ text: child.text, href: child.href });
    } else {
      columns.set(key, {
        title: root?.name ?? child.targetName ?? child.text,
        links: [{ text: child.text, href: child.href }],
      });
    }
  }
  if (columns.size === 0) return null;

  const target =
    item.targetType === 'category' && item.targetId != null
      ? byId.get(item.targetId)
      : undefined;
  const feature = target?.image_key
    ? {
        href: item.href,
        title: target.name,
        description: target.description ?? '',
        image: { src: mediaUrl(target.image_key, imageBaseUrl), alt: target.name },
      }
    : null;

  return { columns: [...columns.values()], feature };
}

const toLink = (item: MenuItem, categories: Category[], imageBaseUrl: string): StorefrontLink => {
  const link: StorefrontLink = { text: item.text, href: item.href };
  const dropdown = toDropdown(item, categories, imageBaseUrl);
  if (dropdown) link.dropdown = dropdown;
  return link;
};

export function buildShellModel(input: ShellInput): StorefrontShellModel {
  const curatedHeaderLinks = input.headerItems.map((item) =>
    toLink(item, input.categories ?? [], input.imageBaseUrl),
  );
  // An explicitly curated menu remains authoritative. Empty-menu stores get a
  // useful category navigation automatically, with no admin wiring required.
  const headerLinks =
    curatedHeaderLinks.length > 0
      ? curatedHeaderLinks
      : categoryNavigation(input.categories ?? []);

  return {
    storeName: input.storeName,
    locale: input.locale ?? 'en',
    returnTo: input.returnTo ?? '/',
    logo: input.logoImageKey
      ? {
          src: mediaUrl(input.logoImageKey, input.imageBaseUrl),
          alt: input.storeName,
          // The header logo is above the fold on every route, so it is never
          // lazy. It has no responsive ladder — one small asset, no usage
          // variants — which is why it carries no srcset or sizes.
          priority: true,
        }
      : null,
    // No announcement configured = no bar at all (captain's call,
    // 2026-12-30): whitespace-only text counts as empty so a stray
    // space in settings never renders an empty placeholder bar.
    announcement: input.announcement.trim()
      ? { text: input.announcement.trim(), href: input.announcementHref.trim() || null }
      : null,
    headerLinks,
    automaticNavigation: input.headerItems.length === 0,
    categoryLinks: (input.categories ?? [])
      .filter((category) => (category.product_count ?? 0) > 0 && category.name.trim() && category.slug.trim())
      .map((category) => ({ text: category.name, href: `/categories/${category.slug}` })),
    // The footer stays a flat directory: only the header renders mega panels.
    footerLinks: input.footerItems.map((item) => ({ text: item.text, href: item.href })),
    search: { action: '/search', query: input.searchQuery },
    cart: {
      enabled: input.cartEnabled,
      href: '/cart',
      count: Math.max(0, Math.floor(Number(input.cartCount) || 0)),
    },
    account: { enabled: input.accountsEnabled, href: '/account' },
    currency: input.currency,
    supportEmail: input.supportEmail,
  };
}
