// Structural subset of ProductSpec, declared locally: importing the products
// form module from a design template would drag shipping code across the
// storefront boundary.
interface SpecRow {
  name: string;
  value: string;
  name_zh?: string;
  value_zh?: string;
}

/**
 * Which size-guide body a physical product page shows. Bracelets, rings and
 * necklaces get the full shared jewelry guide; earrings and charms have no
 * wrist/finger/neck sizing, so they get a short category note instead of
 * irrelevant tables (audit post 49). Service and digital products never
 * reach this: their tabs are gated before the kind is consulted.
 */
export type SizeGuideKind = 'jewelry' | 'earrings' | 'charm';

// The merchant-authored "Item Type" spec is required in the product editor
// and its quick templates are exactly Bracelet/Necklace/Ring/Earrings/Charm,
// so it is the primary signal. Assigned category slugs (the navigation's
// earrings/charms/protection-charm vs bracelets/rings/necklaces) are the
// secondary signal for products whose specs predate the requirement.
// Product name/slug keywords are deliberately NOT used: a "charm bracelet"
// is a bracelet, and guessing from the title would misclassify it.
const EARRING = /\bearrings?\b|耳环|耳饰/;
const CHARM = /\bcharms?\b|挂饰|挂件/;
const SIZED = /\b(?:bracelets?|rings?|necklaces?|pendants?)\b|手链|戒指|项链|吊坠/;

const EARRING_CATEGORIES = new Set(['earrings']);
const CHARM_CATEGORIES = new Set(['charms', 'protection-charm']);
const SIZED_CATEGORIES = new Set(['bracelets', 'rings', 'necklaces']);

/**
 * Classify from the Item Type spec and assigned category slugs. Any sized
 * signal (bracelet/ring/necklace/pendant) wins and conflicting earring+charm
 * signals fall back too, so an ambiguous product keeps the full guide rather
 * than losing sizing information it might need. Only a product positively
 * identified as earrings or a charm, with no sized signal, gets the note.
 */
export function sizeGuideKind(input: {
  specs: SpecRow[];
  categorySlugs: string[];
}): SizeGuideKind {
  const itemType = input.specs
    .filter((spec) => /item\s*type|商品类型/i.test(`${spec.name} ${spec.name_zh ?? ''}`))
    .map((spec) => `${spec.value} ${spec.value_zh ?? ''}`.toLowerCase())
    .join(' ');
  const slugs = input.categorySlugs.map((slug) => slug.toLowerCase());

  const sized = SIZED.test(itemType) || slugs.some((slug) => SIZED_CATEGORIES.has(slug));
  if (sized) return 'jewelry';

  const earrings = EARRING.test(itemType) || slugs.some((slug) => EARRING_CATEGORIES.has(slug));
  const charm = CHARM.test(itemType) || slugs.some((slug) => CHARM_CATEGORIES.has(slug));
  if (earrings && !charm) return 'earrings';
  if (charm && !earrings) return 'charm';
  return 'jewelry';
}

/** Spec rows that carry this piece's own measurements, for the category note. */
const DIMENSION_NAME = /dimension|size|length|width|height|weight|drop|尺寸|长度|宽度|高度|重量|垂长/i;

export function dimensionSpecs(specs: Array<{ name: string; value: string }>): Array<{ name: string; value: string }> {
  return specs.filter((spec) => DIMENSION_NAME.test(spec.name));
}
