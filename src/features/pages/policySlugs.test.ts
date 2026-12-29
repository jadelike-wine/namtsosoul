import { describe, expect, it } from 'vitest';
import { isPolicySlug, POLICY_SLUGS, policySlugWarning } from './policySlugs';

describe('policySlugs', () => {
  it('covers the seven hard-coded policy slugs', () => {
    expect(POLICY_SLUGS).toHaveLength(7);
    for (const slug of POLICY_SLUGS) expect(isPolicySlug(slug)).toBe(true);
    expect(isPolicySlug('our-story')).toBe(false);
  });
  it('warns bilingually with the slug named', () => {
    expect(policySlugWarning('return-warranty', true)).toContain('return-warranty');
    expect(policySlugWarning('return-warranty', true)).toContain('静默消失');
    expect(policySlugWarning('contact', false)).toContain('disappear silently');
  });
});
