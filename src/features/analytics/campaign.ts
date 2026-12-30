// Campaign (UTM) attribution across the consent delay (audit 34):
// GA only loads after "Allow analytics", so a visitor who lands with
// utm_* tags, browses a few pages, then consents would be recorded as
// direct — the landing URL is gone by then. The inline script in
// Analytics.astro mirrors this logic: on landing it stashes the five
// whitelisted tags in sessionStorage (first touch wins for the tab
// session, nothing is sent anywhere), and the first GA config after
// consent merges the stash under whatever the current URL carries.
// Declining consent clears the stash. Click ids (gclid/fbclid/…) are
// deliberately never stashed — that stays a captain-level privacy call.

export const UTM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
] as const;

export type CampaignTags = Partial<Record<(typeof UTM_KEYS)[number], string>>;

const MAX_VALUE = 200;

/** Whitelisted utm_* tags from a query string, values truncated. */
export function extractCampaign(search: string): CampaignTags {
  const params = new URLSearchParams(search);
  const tags: CampaignTags = {};
  for (const key of UTM_KEYS) {
    const value = params.get(key);
    if (value) tags[key] = value.slice(0, MAX_VALUE);
  }
  return tags;
}

/** Parse a stashed JSON payload; anything off-whitelist is dropped. */
export function parseStashedCampaign(raw: string | null): CampaignTags {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const tags: CampaignTags = {};
    for (const key of UTM_KEYS) {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === 'string' && value) tags[key] = value.slice(0, MAX_VALUE);
    }
    return tags;
  } catch {
    return {};
  }
}

/**
 * Current URL tags win per key; the stash only fills gaps. Returns the
 * query string for GA page_location ('' when there is nothing honest
 * to report).
 */
export function campaignQuery(current: CampaignTags, stashed: CampaignTags): string {
  const params = new URLSearchParams();
  for (const key of UTM_KEYS) {
    const value = current[key] ?? stashed[key];
    if (value) params.set(key, value.slice(0, MAX_VALUE));
  }
  return params.toString();
}
