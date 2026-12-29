/**
 * Web app manifest, built per-request so `name` follows the runtime
 * storeName (admin Settings) instead of a static file that would drift
 * the moment a merchant renames the shop — the reason no manifest
 * shipped before. Pure builder; the route supplies the resolved name.
 *
 * Deliberately locale-independent: the manifest is shared-cacheable,
 * and a cookie-varying body behind `s-maxage` would serve one
 * shopper's language to the next. `name` is the merchant's own string
 * either way; only the boilerplate description would localize.
 */

/**
 * Browser chrome / splash colour. Must stay in sync with
 * `--color-paper` in src/design/tokens.css (the #282828 dark canvas);
 * the meta tag in Layout.astro reads this same constant so the two
 * surfaces cannot drift from each other, only from the token.
 */
export const THEME_COLOR = '#282828';

/**
 * Home-screen label: Android truncates around 12 characters, so a long
 * store name keeps its first words rather than being cut mid-word.
 * A single long word (or CJK name, where spaces may not exist) is
 * hard-truncated — still the merchant's own name, just shortened.
 */
export function shortName(storeName: string): string {
  const name = storeName.trim();
  if (name.length <= 12) return name;
  const words = name.split(/\s+/);
  let short = '';
  for (const word of words) {
    const next = short ? `${short} ${word}` : word;
    if (next.length > 12) break;
    short = next;
  }
  return short || name.slice(0, 12);
}

export interface WebManifest {
  name: string;
  short_name: string;
  description: string;
  id: string;
  start_url: string;
  scope: string;
  display: string;
  background_color: string;
  theme_color: string;
  categories: string[];
  icons: { src: string; sizes: string; type: string; purpose: string }[];
}

export function buildWebManifest(storeName: string): WebManifest {
  const name = storeName.trim() || 'Shop';
  return {
    name,
    short_name: shortName(name),
    description: `Shop ${name}.`,
    // Stable identity across start_url changes; scope pins the
    // installed app to this origin's storefront.
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: THEME_COLOR,
    theme_color: THEME_COLOR,
    categories: ['shopping'],
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
