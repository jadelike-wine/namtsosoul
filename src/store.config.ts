import type { DeepPartial, SiteConfig } from './config';
import { storeShipping } from './features/shipping/storePolicy';

/**
 * YOUR store's settings — the one config file you edit. List ONLY what you
 * change; everything else inherits the defaults in `config.ts`. These values
 * are deep-merged on top of those defaults (arrays replace wholesale).
 *
 * Upstream (the template) never edits this file, so pulling template updates
 * won't conflict with your settings. See `store.config.example.ts` for the
 * build-time customization surface. Common overrides:
 *
 *   currency: 'usd',
 *   images: { maxWidth: 1000 },
 * Operational switches and integrations belong in Admin → Settings.
 */
const STORE_NAME = 'kailashorigin';

export const storeOverrides: DeepPartial<SiteConfig> = {
  storeName: STORE_NAME,
  shipping: storeShipping,
  // Admin → Settings → Email can override the sender display name at runtime;
  // keep the build-time fallback aligned with the store name.
  email: { fromName: STORE_NAME },
  // Product categories under this top-level category render as the product
  // page's separate "By intention" chip group.
  intentRoot: 'Blessings by Intention',
  productPackaging: 'Individually packed in a Kailash Origin box with a drawstring pouch.',
};
