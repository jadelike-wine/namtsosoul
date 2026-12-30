import { describe, expect, it } from 'vitest';
import { campaignQuery, extractCampaign, parseStashedCampaign } from './campaign';

describe('campaign tags', () => {
  it('extracts only the five whitelisted utm keys, truncated', () => {
    const tags = extractCampaign(
      '?utm_source=ig&utm_campaign=' + 'x'.repeat(300) + '&gclid=secret&size=17',
    );
    expect(tags.utm_source).toBe('ig');
    expect(tags.utm_campaign).toHaveLength(200);
    expect(Object.keys(tags)).toEqual(['utm_source', 'utm_campaign']);
  });

  it('parses a stash defensively, dropping off-whitelist values', () => {
    expect(parseStashedCampaign(null)).toEqual({});
    expect(parseStashedCampaign('not json')).toEqual({});
    expect(parseStashedCampaign('{"utm_source":"ig","gclid":"x","utm_medium":3}')).toEqual({
      utm_source: 'ig',
    });
  });

  it('current URL wins per key, stash fills the consent-delay gap', () => {
    const stashed = { utm_source: 'ig', utm_campaign: 'spring' };
    expect(campaignQuery({}, stashed)).toBe('utm_source=ig&utm_campaign=spring');
    expect(campaignQuery({ utm_source: 'share' }, stashed)).toBe(
      'utm_source=share&utm_campaign=spring',
    );
    expect(campaignQuery({}, {})).toBe('');
  });
});
