# Product taxonomy for AI classification

This document records the product classification structure shown in the
reference screenshots. It is a classification guide for future product data;
it is not a list of pages that must all be shown in the storefront.

## Classification rules

- A product may receive more than one category, including categories from
  different groups. For example, one item can be a bracelet, use handcrafted
  silver, and represent protection.
- Use the most specific available category. Keep the parent category as part
  of the hierarchy, but do not add a parent tag when assigning a child already
  expresses the same fact unless the parent is independently useful.
- `All Products` is a navigation link, not a product tag.
- `New In`, `Ritual & Ceremony`, `Everyday Blessings`, `Our Brand`, and
  `Rewards` are navigation or editorial links, not product tags by default.
- A category is displayed in the storefront only when it contains at least one
  active product. A parent category remains visible when an active product is
  assigned to one of its descendants.
- Empty categories should remain in the taxonomy document or admin as planned
  categories, but they should not be displayed in the storefront navigation.
- Do not infer a category only from a vague product name. Prefer the product's
  materials, form, description, symbolism, and intended use.

## Navigation and product categories

The reference navigation contains the following product taxonomy. Items under a
heading are candidate product categories unless marked as navigation-only.

### Categories

- Bracelets
- Necklaces
- Earrings
- Rings
- Charm
- Bag
- Tibetan Rug
- Offerings

`All Products` belongs here as a navigation-only link to the complete catalog.

### Material Poetry

- Nomadic Weaves
- Sky Minerals
- Sacred Metals
- Earth & Bone
- Ritual Relics

### Calling

- Compassion
- Fearless Courage
- Longing Love
- Inner Stillness
- Pure Devotion
- Relief
- Spiritual Clarity
- Sacred Solitude
- Prayerful Intention

### Blessings by Intention

- Wealth
- Love
- Health
- Protection
- Career
- Om Mani Padme Hum

### Himalayan Style

- All Himalayan Jewelry
- Woven & Braided
- Style Inheritance
- 108 Mala Beads
- Dzi Beads
- Protection Charm
- Tibetan Rug

`All Himalayan Jewelry` is a collection/category link, not a replacement for
the more specific categories below it.

### Sacred Materials

- All Crystal & Gem
- Turquoise
- Tibetan Thokcha
- Clear Quartz
- Handcrafted Silver
- Amethyst
- Citrine
- Gemstones

### By Totem

- Om Mani Padme Hum
- Vajra
- Zakiram
- Kailash
- Mandala Palace
- Zodiac Guardians

### Collectibles

- Antique

## Duplicate names and canonical paths

Some labels intentionally occur in more than one group. They should be treated
as different taxonomy paths when their meaning is different:

- `Tibetan Rug` → `Categories / Tibetan Rug` and
  `Himalayan Style / Tibetan Rug`
- `Protection` → `Blessings by Intention / Protection`
- `Protection Charm` → `Himalayan Style / Protection Charm`
- `Om Mani Padme Hum` → `Blessings by Intention / Om Mani Padme Hum` and
  `By Totem / Om Mani Padme Hum`

When storing these in the category tree, use the full parent path as the
canonical identity and generate a unique slug for each path. The display label
may be the same.

## Suggested AI output

When classifying a product, return only categories supported by the product
data, grouped by their canonical path:

```json
{
  "categories": [
    "Categories / Bracelets",
    "Material Poetry / Sacred Metals",
    "Blessings by Intention / Protection"
  ],
  "confidence": "high",
  "evidence": [
    "product is a bracelet",
    "handcrafted silver is stated in the description",
    "the product description explicitly says protection charm"
  ]
}
```

If the evidence is insufficient, omit the uncertain category rather than
guessing. The storefront visibility rule is data-driven: once a correctly
classified active product is assigned, its non-empty category appears
automatically.
