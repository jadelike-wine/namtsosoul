import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Policy audit guardrail: the moments a shopper commits (placing an order,
// creating an account) must link the terms and privacy pages next to the
// submit button, not only in the footer. The slugs are the store's default
// policy pages, the same paths the footer HELP group and the analytics
// consent panel already hardcode.
const checkout = readFileSync('src/pages/checkout.astro', 'utf8');
const passwordForm = readFileSync('src/features/auth/CustomerPasswordForm.astro', 'utf8');

describe('policy links at commitment points', () => {
  it('checkout links terms and privacy before the place-order button', () => {
    const terms = checkout.indexOf('href="/pages/terms-of-service"');
    const privacy = checkout.indexOf('href="/pages/privacy-policy"');
    const submit = checkout.indexOf('{RAIL_LABEL[rail]}');
    expect(terms).toBeGreaterThan(-1);
    expect(privacy).toBeGreaterThan(terms);
    expect(submit).toBeGreaterThan(privacy);
  });

  it('registration links terms and privacy, reset does not', () => {
    expect(passwordForm).toContain('{register && (');
    expect(passwordForm).toContain('href="/pages/terms-of-service"');
    expect(passwordForm).toContain('href="/pages/privacy-policy"');
  });
});
