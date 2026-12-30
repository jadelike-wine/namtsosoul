/**
 * Presentation models for store-owned templates.
 *
 * These are the ONLY shapes an editable storefront file receives. Database rows
 * are deliberately absent: a row would publish internal numeric IDs, storage
 * keys, mutable columns, and query-specific accidents as a de facto contract,
 * and every one of those becomes something a template edit can break.
 *
 * Two rules govern what belongs here:
 *
 * 1. Values arrive resolved. A template never derives an R2 URL, calculates
 *    money, infers stock from a quantity, or constructs an API path.
 * 2. The contract stays as small as the default template needs. Every field is
 *    a compatibility promise; an unused one is a promise bought for nothing.
 */

import type { Locale } from '../i18n/locale';

/** Re-exported so a template/control can name an icon without importing the
 *  settings layer (which owns the validation enum as its single source). */
export type BrandValueIcon = import('../settings/brandValues').BrandValueIcon;

/**
 * A fully resolved image. Never an image key and never an unresolved delivery
 * choice: `src`/`srcset` already reflect the store's original-vs-Cloudflare
 * setting and the usage's width ladder, decided in the builder where that
 * setting is known.
 */
export interface StorefrontImage {
  /** Root-relative or absolute URL; never an R2 key. */
  src: string;
  /** Responsive candidates, when the delivery mode produces a ladder. */
  srcset?: string;
  /** Browser sizing hint paired with `srcset`. */
  sizes?: string;
  alt: string;
  /**
   * Marks the page's likely LCP image. Upstream decides this, because it
   * selects both the wider fallback candidate and the eager/high-priority
   * attributes — a template that could set one without the other would be able
   * to silently regress LCP.
   */
  priority: boolean;
}

/** A product as a catalog/search/recommendation card. */
export interface ProductCardModel {
  /** `prod_` public ID. Never a row ID. */
  id: string;
  name: string;
  /** Root-relative product URL. */
  href: string;
  image: StorefrontImage;
  /** Server-formatted price in the store's currency. Display only — money is
   *  never posted back from a template as authority. */
  formattedPrice: string;
  /** Lowest purchasable variant price in minor units (product price when the
   *  product has no variants). `formattedPrice` is this value formatted.
   *  Display only — the server recomputes every total. */
  priceCents?: number;
  /** Compare-at price in minor units when authored above `priceCents`, else
   *  null/absent. Pass-through for surfaces that show a strikethrough; the
   *  home selector sections deliberately do not render it. */
  compareAtCents?: number | null;
  /** True when purchasable variant prices differ, so `formattedPrice` is a
   *  starting ("From") price rather than the only price. */
  priceVaries?: boolean;
  /** Availability as a boolean, deliberately not a quantity: exact stock counts
   *  stay private, and bucket-level changes avoid cache invalidation. */
  inStock: boolean;
  /** Localized new-arrival badge ("New" / "新品") for recently listed
   *  products, same 30-day window as the home selector. Absent/undefined =
   *  render no badge; copy is already localized. */
  badge?: string;
  /** Distinct purchasable pools total 1-5 (boolean only, no count). */
  lowStock?: boolean;
  /** Ritual/service (or digital) product per isServiceProduct: catalog
   *  cards label it so services mixed into the grid are not mistaken for
   *  shipped jewelry. Home/related pools exclude services upstream. */
  serviceProduct?: boolean;
  /** Outlined chips in display order: the product's most specific category
   *  names (at most two, leaf categories first), then its material tags,
   *  deduplicated. Empty/absent = render no chip row at all. */
  chips?: string[];
}

/** One column of a header dropdown: a category root, then its curated links. */
export interface StorefrontNavColumn {
  /** Root category name — the column heading, plain text rather than a link. */
  title: string;
  links: StorefrontLink[];
}

/** Optional editorial card at the right of a dropdown. */
export interface StorefrontNavFeature {
  href: string;
  title: string;
  description: string;
  image: { src: string; alt: string };
}

/** The mega-menu panel for one top-level header link. */
export interface StorefrontNavDropdown {
  columns: StorefrontNavColumn[];
  feature: StorefrontNavFeature | null;
}

/** A resolved navigation link. Targets are validated upstream, so a template
 *  never renders a dead link or has to ask whether one is publishable. */
export interface StorefrontLink {
  text: string;
  href: string;
  /** Present only when this header link has visible category children. */
  dropdown?: StorefrontNavDropdown;
}

/**
 * Everything the header and footer need, for every route that renders them.
 *
 * The shell is not browse-only: it wraps cart, checkout, payment, account, and
 * Admin login too. So this model is deliberately inert — links, labels, and
 * flags. Nothing here can start a request or change state.
 */
export interface StorefrontShellModel {
  storeName: string;
  /** Interface language for this request — templates branch on this, not a cookie. */
  locale: Locale;
  /** Current path + query. A language change returns here; /api/locale validates it again. */
  returnTo: string;
  /** Resolved header logo, or null to fall back to the store name as text. */
  logo: StorefrontImage | null;
  /** Escaped message plus an already-validated link, or null when unset. */
  announcement: { text: string; href: string | null } | null;
  headerLinks: StorefrontLink[];
  /** All product-backed categories, including descendants, for grouped navigation. */
  categoryLinks?: StorefrontLink[];
  /** False when the merchant has explicitly curated the header in Admin. */
  automaticNavigation?: boolean;
  footerLinks: StorefrontLink[];
  /** Form action plus the current query, so the field repopulates on /search. */
  search: { action: string; query: string };
  /** `count` is the initial item count from the shared `cart_n` mirror cookie;
   *  the shell script owns every later update. */
  cart: { enabled: boolean; href: string; count: number };
  account: { enabled: boolean; href: string };
  /** Store currency ISO code (lowercase, build-time) for the footer price
   *  disclosure; optional so older model builders keep working. */
  currency?: string;
  /** Customer-facing support address (resolved reply-to; see
   *  supportContact.ts). Optional so older model builders keep working;
   *  absent renders the published default. */
  supportEmail?: string;
}

/** One sort control. `current` marks the field the list is ordered by; clicking
 *  it again flips direction, which is why `href` already carries the flip. */
export interface StorefrontSortOption {
  label: string;
  href: string;
  current: boolean;
  /** Direction currently applied, on the current option only. */
  direction: 'asc' | 'desc' | null;
  /** Direction this link will apply (the flip on the current option, the
   * field's natural direction otherwise), so controls can name the outcome
   * instead of leaving shoppers to guess from an arrow. */
  nextDirection: 'asc' | 'desc';
}

/** A catalog category chip: subtree active-product count plus current state. */
export interface CatalogCategoryLink extends StorefrontLink {
  count: number;
  current: boolean;
}

export interface StorefrontSortModel {
  options: StorefrontSortOption[];
}

/** A page link, or an elision gap when `page` is null. */
export interface StorefrontPaginationItem {
  page: number | null;
  href: string | null;
  current: boolean;
}

export interface StorefrontPaginationModel {
  page: number;
  totalPages: number;
  prevHref: string | null;
  nextHref: string | null;
  /** Windowed page list, gaps included — e.g. 1 … 4 5 6 … 20. */
  items: StorefrontPaginationItem[];
}

/**
 * The catalog, rendered at both `/` and `/products`.
 *
 * Every URL here is already built and bounded. A template neither parses query
 * parameters nor constructs them: page and sort links carry the exact query
 * semantics the catalog depends on, including dropping defaults so the canonical
 * URL stays clean and cacheable.
 */
export interface CatalogPageModel {
  eyebrow: string;
  heading: string;
  /** Total active products across every page, not the cards on this page. */
  total: number;
  /** 1-based inclusive range shown on this page; both 0 when empty. */
  resultFrom: number;
  resultTo: number;
  categories: CatalogCategoryLink[];
  products: ProductCardModel[];
  sort: StorefrontSortModel;
  pagination: StorefrontPaginationModel;
}

/** The homepage hero: an editorial banner or a product-photo split. */
export interface HomeHeroModel {
  image: StorefrontImage;
  layout: 'full-bleed' | 'split';
}

/** One hero carousel slide, copy already resolved for rendering. */
export interface HomeHeroSlideModel {
  image: StorefrontImage;
  title: string;
  subtitle: string;
  ctaLabel: string;
  ctaHref: string;
  /** True for the pre-configuration placeholder slides. */
  placeholder: boolean;
  /** True when headline/CTA are baked into the artwork: the template
   *  renders the whole banner as one link with no HTML overlay copy. */
  baked?: boolean;
}

/** One top-level collection entry, with its resolved category photo if any. */
export interface HomeCollectionModel {
  text: string;
  href: string;
  image: StorefrontImage | null;
  /** Active products in the category subtree; absent = render no count. */
  productCount?: number;
}

/**
 * A homepage product card plus its editorial image slots: the large worn/
 * lifestyle photo chosen for the home sections (cover as fallback), the small
 * cover beside it, and the cover thumbnail for grids. Absent when the section
 * renders plain cards instead.
 */
/** Resolved selector price: lowest purchasable variant price, formatted.
 *  `fromPrice` marks the starting-price case (variant prices differ) and
 *  `formatted` already carries the localized From marker. Compare-at is
 *  passed through for completeness; home selector sections do not render it. */
export interface SelectorPrice {
  formatted: string;
  compareAtFormatted?: string;
  fromPrice: boolean;
}

/**
 * One item of a home selector section (NEW DROPS / KAILASH SELECTION): a card
 * plus its three editorial image slots and resolved selector price. This is
 * the contract the shared selector component consumes; the home loader always
 * fills `drops` and `price` for section items.
 */
export type SelectorItem = ProductCardModel & {
  drops: {
    large: StorefrontImage;
    small: StorefrontImage;
    thumbnail: StorefrontImage;
  };
  price: SelectorPrice;
  /** Material/craft curation reason (SELECTION only), sourced from the
   *  product's own specs/material tags. Absent = render nothing; the
   *  loader never invents copy. */
  selectionReason?: string;
};

export type HomeProductModel = ProductCardModel & {
  drops?: SelectorItem['drops'];
  price?: SelectorPrice;
  badge?: string;
  selectionReason?: string;
};

/**
 * The brand homepage model — see features/storefront/home.ts. Copy and layout
 * live in the store-owned Home template; the model carries only what must be
 * resolved from data: the resolved hero, top-level collections with their
 * images, the NEW DROPS products, the KAILASH SELECTION products, and the
 * published brand page when one exists.
 */
export interface HomeModel {
  /** Interface language for this request; templates branch on this for aria labels. */
  locale?: Locale;
  /** Resolved hero, or null when there is no usable banner or product photo. */
  hero: HomeHeroModel | null;
  /** Carousel slides; when non-empty they replace the classic hero. */
  heroSlides?: HomeHeroSlideModel[];
  collections: HomeCollectionModel[];
  /**
   * NEW DROPS: the newest purchasable physical products, newest first
   * (sold-out and ritual/service products are skipped and backfilled).
   */
  products: HomeProductModel[];
  /** NEW DROPS "view all" target: the new-arrivals collection when one
   *  exists, else the generic catalog (never a dead end). */
  productsViewAllHref?: string | null;
  /**
   * KAILASH SELECTION: admin-configured picks first, then featured/selection-
   * tagged, then newest backfill — never repeating a NEW DROPS product, never
   * sold-out or service. Empty = render no selection section.
   */
  selection: HomeProductModel[];
  /** SELECTION "view all" target: the curated collection when one exists,
   *  else the generic catalog. */
  selectionViewAllHref?: string | null;
  /** Published brand/about page link, or null when none is available. */
  brandLink?: StorefrontLink | null;
}

/**
 * One gallery image. `anchor` is the in-page target the thumbnails link to and
 * the variant selector points at — a `pimg_` public ID (the object key only as
 * a pre-backfill fallback), never a row ID.
 */
export interface StorefrontGalleryImage {
  anchor: string;
  videoSrc?: string;
  hero: StorefrontImage;
  /** Full-resolution rendition for the zoom viewer, never cropped or
   *  downscaled. The inline hero stays on the responsive delivery ladder. */
  full: StorefrontImage;
  thumbnail: StorefrontImage;
}

/** A selectable variant. `priceCents` is present because the live price script
 *  reads it; it is display-only, and the server recomputes every total. */
export interface StorefrontVariant {
  id: string;
  label: string;
  formattedPrice: string;
  priceCents: number;
  soldOut: boolean;
  /** Pre-selected only when deep-linked/re-rendered or the lone option; otherwise the shopper must choose. */
  defaultSelected: boolean;
  /** Gallery anchor to scroll to when this variant is chosen; '' when none. */
  imageAnchor: string;
  sizeLabels?: { inch: string; cm: string } | null;
  customSize?: boolean;
}

/** A checkbox add-on layered on the line price. */
export interface StorefrontExtra {
  id: string;
  label: string;
  formattedPriceDelta: string;
  priceDeltaCents: number;
}

/**
 * Everything the purchase controls need, with every decision already made.
 *
 * A template must not receive stock quantities or re-derive which buttons to
 * show: `soldOut` already accounts for variant-level inventory, and
 * `showAddToCart`/`showBuyNow` already fold in the store's runtime cart and
 * buy-now toggles and whether any payment rail can actually take money.
 */
export interface ProductPurchaseModel {
  /** `prod_` public ID, submitted by both forms. */
  productId: string;
  cartAction: string;
  expressAction: string;
  hasOptions: boolean;
  soldOut: boolean;
  showAddToCart: boolean;
  showBuyNow: boolean;
  /** Merchant's name for the variant group, e.g. "Size". */
  variantLabel: string | null;
  variants: StorefrontVariant[];
  styles?: {
    action: string;
    choices: { id: string; label: string; soldOut: boolean }[];
    selectedId: string | null;
    canBuy: boolean;
    displayUnit: 'in' | 'cm';
    customSize: string;
    customSizeUnit: 'in' | 'cm';
    qty: number;
    note: string;
    extras: Set<string>;
  };
  extras: StorefrontExtra[];
  /** Largest quantity one line may hold — the cart's per-line maximum. The
   *  server enforces it; the control only reads it for the field's limit. */
  maxQty: number;
  /** Longest item note (in characters) the cart accepts; a longer one is
   *  refused rather than cut. */
  noteMaxLength: number;
  /** Blessing/ritual service: the item note is where the name and blessing
   *  wording go (or the order note at checkout — one place is enough). */
  serviceProduct?: boolean;
}

/**
 * One store-wide story block on the product page's lower half.
 *
 * `bodyHtml` is already rendered from Markdown and sanitized (the same
 * `renderMarkdown` trust boundary as pages and product descriptions), so a
 * template embeds it and never parses it again. Everything here comes from ONE
 * merchant-managed document that every product page shares; per-product
 * narrative stays in `designStoryHtml`.
 */
export interface ProductStoryBlockModel {
  /** Small uppercase kicker above the title, or null. */
  eyebrow: string | null;
  title: string | null;
  /** Sanitized rich text, or null when the block has no body. */
  bodyHtml: string | null;
  /** Resolved image, or null for a text-only block. */
  image: StorefrontImage | null;
  /** Optional validated call to action. */
  link: StorefrontLink | null;
}

/** One "what to expect" card. `icon` is always one of the validated keys; the
 *  template maps it to a local SVG, never to merchant-supplied markup. */
export interface BrandValueItemModel {
  icon: BrandValueIcon;
  title: string;
  /** Short plain-text explanation, or null. */
  body: string;
}

export interface BrandValuesModel {
  eyebrow: string;
  title: string;
  items: BrandValueItemModel[];
}

/** The store-wide FAQ section, or null when it is off / has no complete pairs. */
/** Metadata the ROUTE emits. Never handed to a template: escaping and canonical
 *  correctness are not presentation decisions. */
export interface ProductSeoModel {
  title: string;
  description: string | null;
  /** Root-relative image path for the social card. */
  imagePath: string;
  /** Authored alt of the card image (gallery alt, else product name). */
  imageAlt: string;
  /** og:price:amount/currency, same display price the page and the
   *  JSON-LD offer announce (lowest variant / selected style). */
  ogPrice: { amount: string; currency: string };
  /** Serialized JSON-LD, already escaped for embedding in a script tag. */
  jsonLd: string;
}

/**
 * One blessing service in the product page's add-on bar. Price and copy are
 * resolved from the service product row upstream; the template only renders
 * the row and its one-tap add form. `slug` is the public handle the client
 * script matches against the cart drawer to show the already-added state.
 */
export interface AddonServiceModel {
  /** `prod_` public ID, submitted by the add form. */
  id: string;
  slug: string;
  name: string;
  /** One plain-text sentence; empty = render no subtitle. */
  subtitle: string;
  /** Server-formatted price, shown with a leading + by the template. */
  formattedPrice: string;
  /** Strikethrough compare-at price; present only when the row's
   *  compare_at_cents exceeds the price — never fabricated. */
  formattedCompareAtPrice?: string;
  image: StorefrontImage;
  /** Root-relative product URL for shoppers who want the full story first. */
  href: string;
}

export interface ProductDetailModel {
  id: string;
  /** Public handle; the recently-viewed client script records/excludes it. */
  slug: string;
  name: string;
  /** Blessing services offered under the buy buttons; empty/absent = no bar. */
  addonServices?: AddonServiceModel[];
  /** Short plain-text introduction, published policy links, material tags, and
   *  spec rows — each empty/absent value means "render nothing for it". */
  summary?: string | null;
  policyLinks?: StorefrontLink[];
  /** Material tag chips; empty list = the tag row stays hidden. */
  materialTags?: string[];
  /** Categories whose top-level ancestor is the configured intent root, as
   *  links. Shown as a filled chip group, separate from the material tags;
   *  empty/absent = render no intent group. */
  intentCategories?: StorefrontLink[];
  /** Ordered name/value pairs for the "Specs" disclosure; empty = hidden. */
  specs?: Array<{ name: string; value: string }>;
  /** Raw Markdown source (also what the catalog API returns). */
  description: string | null;
  /** Rendered, sanitized HTML (renderMarkdown: raw HTML escaped, schemes
   *  filtered). The design shows THIS, inside its .markdown-content prose styles —
   *  never the raw source. */
  descriptionHtml: string | null;
  /** Rendered, sanitized "About the design" body (same renderMarkdown trust
   *  boundary); null = the merchant has not authored one, so hide the block. */
  designStoryHtml?: string | null;
  /** Store-wide brand/craft blocks shown below the purchase area. Empty = the
   *  merchant has not configured (or has switched off) the section. */
  story?: ProductStoryBlockModel[];
  /** Store-wide trust cards and FAQ shown after the story, before the
   *  recommendations. Absent = nothing configured, switched off, or blank. */
  brandValues?: BrandValuesModel | null;
  /** Lowest variant price when they differ, else the product price. */
  formattedPrice: string;
  /** Raw minor units for the live price script; display-only. */
  priceCents: number;
  currency: string;
  /** Customer-facing support address for the info-tab contact lines and
   *  size guide (resolved reply-to; see supportContact.ts). */
  supportEmail?: string;
  /** True when variants disagree on price, so the header reads "from …". */
  priceVaries: boolean;
  soldOut: boolean;
  /** Localized new-arrival badge (same 30-day window as catalog cards);
   *  absent outside the window or when sold out (sold-out pill wins). */
  badge?: string;
  /** Buy-box expectation line (shipping/timing, config-derived, already
   *  localized); null/absent = service or digital, render nothing. */
  buyBoxExpectation?: string | null;
  /** Shopper-facing names of rails that can actually take money (demo
   *  excluded upstream); empty/absent = render no payment marks. */
  paymentMarks?: string[];
  /** Printed SKU, set only when every option row agrees on one value. */
  sku?: string | null;
  /** GA4 view_item/add_to_cart identity: public id, display name and the
   *  displayed price in MAJOR units, resolved upstream so the template
   *  only stamps data attributes. Absent = send no ecommerce event. */
  analytics?: {
    itemId: string;
    itemName: string;
    priceMajor: number;
    currency: string;
    decimals: number;
  };
  /** Low-stock nudge, already gated: never set for a product with variants. */
  lowStock: boolean;
  styleStock?: number;
  digitalDelivery: boolean;
  /** Ritual/service product (see isServiceProduct): the jewelry size guide,
   * jewelry warranty, and parcel-shipping copy do not apply, so the product
   * page hides those information tabs. Absent = physical product. */
  serviceProduct?: boolean;
  /** Which size-guide body to render (see sizeGuideKind): earrings/charms
   *  get a category note, everything else the full jewelry guide. */
  sizeGuideKind?: 'jewelry' | 'earrings' | 'charm';
  /** This piece's recorded measurement spec rows, shown in the earrings/
   *  charm size-guide note. Empty/absent = none recorded. */
  sizeGuideDimensions?: Array<{ name: string; value: string }>;
  categories: StorefrontLink[];
  /** More than one image means the gallery renderer; one or none is the single
   *  hero. The distinction is the template's to make. */
  images: StorefrontGalleryImage[];
  /** Hero for the single-image case, already resolved. */
  heroImage: StorefrontImage;
  /** Full-resolution companion to `heroImage` for the zoom viewer. Absent when
   *  the product has no stored photo; the viewer then stays closed. */
  heroFullImage?: StorefrontImage;
  related: ProductCardModel[];
  /** Where "back to shop" goes — the catalog at /products. */
  backHref: string;
  /** Validated message from ?error=, or null. */
  error: string | null;
}

/**
 * A merchant-authored content page.
 *
 * `html` is ALREADY rendered from Markdown and sanitized. A template embeds it
 * and does not parse, re-sanitize, or transform it: the trusted-HTML boundary
 * is upstream, and moving any part of it into an editable file would move the
 * XSS surface with it.
 */
export interface ContentPageModel {
  title: string;
  /** Rendered, sanitized page body. */
  html: string;
  /** Layout preset key, exposed as a data attribute so presets can target it. */
  layout: string;
  /** Inline custom properties for the preset's measure and title alignment. */
  layoutStyle: string;
  /** Localized "Home" label for the breadcrumb; omit to hide it. */
  breadcrumbHomeLabel?: string;
  /** Localized breadcrumb nav aria-label. */
  breadcrumbLabel?: string;
  /** h2/h3 outline for an in-page TOC; rendered only with 3+ entries. */
  toc?: { id: string; text: string; level: 2 | 3 }[];
  /** Localized TOC heading / aria-label. */
  tocLabel?: string;
  /** Shown instead of a blank article when the body is empty. */
  emptyLabel?: string;
  /** Conversion exit at the foot of the page (catalog link). */
  shopHref?: string;
  shopLabel?: string;
  /** Localized share-button label; omit to hide the button. */
  shareLabel?: string;
  /** Localized "Last updated …" line; omit to hide it. */
  updatedLabel?: string;
  /** ISO date (YYYY-MM-DD) for the updated line's <time datetime>. */
  updatedIso?: string;
}
