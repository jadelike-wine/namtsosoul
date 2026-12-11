import { describe, it, expect } from 'vitest';
import { CARRIERS, carrierName, trackingUrl } from './tracking';

describe('carrierName', () => {
  it('names both DHL products distinctly', () => {
    // They are booked in different portals and carry different number formats,
    // so collapsing them into one "DHL" would hide which one to expect.
    expect(carrierName('dhl_express')).toBe('DHL Express');
    expect(carrierName('dhl_ecommerce')).toBe('DHL eCommerce');
  });

  it('resolves the legacy bare `dhl` code to Express', () => {
    // Rows written before the split must not show a dead carrier name.
    expect(carrierName('dhl')).toBe('DHL Express');
  });

  it('falls back to the raw code for an unknown carrier', () => {
    expect(carrierName('canada_post')).toBe('canada_post');
  });

  it('renders an em dash when no carrier is recorded', () => {
    expect(carrierName(null)).toBe('—');
  });

  it('offers both DHL products in the fulfillment menu', () => {
    const codes = CARRIERS.map((c) => c.code);
    expect(codes).toContain('dhl_express');
    expect(codes).toContain('dhl_ecommerce');
    // The legacy code is for reading old rows only — never a new choice.
    expect(codes).not.toContain('dhl');
  });
});

describe('trackingUrl', () => {
  it('sends both DHL products to the universal resolver', () => {
    const express = trackingUrl('dhl_express', '1234567890');
    const ecommerce = trackingUrl('dhl_ecommerce', 'GM1234567890123456');
    expect(express).toBe('https://www.dhl.com/global-en/home/tracking.html?tracking-id=1234567890');
    expect(ecommerce).toBe(
      'https://www.dhl.com/global-en/home/tracking.html?tracking-id=GM1234567890123456',
    );
  });

  it('treats a legacy `dhl` row as Express', () => {
    expect(trackingUrl('dhl', '1234567890')).toBe(trackingUrl('dhl_express', '1234567890'));
  });

  it('builds the carrier-specific URLs for the other three', () => {
    expect(trackingUrl('usps', '9400111')).toBe(
      'https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111',
    );
    expect(trackingUrl('ups', '1Z999')).toBe('https://www.ups.com/track?tracknum=1Z999');
    expect(trackingUrl('fedex', '7712345')).toBe(
      'https://www.fedex.com/fedextrack/?trknbr=7712345',
    );
  });

  it('returns null rather than a broken link when it cannot build one', () => {
    // The UI shows the bare number in these cases — never a dead anchor.
    expect(trackingUrl('other', 'X1')).toBeNull();
    expect(trackingUrl('canada_post', 'X1')).toBeNull();
    expect(trackingUrl('dhl_express', null)).toBeNull();
    expect(trackingUrl(null, '1234567890')).toBeNull();
  });

  it('treats a blank number as missing', () => {
    expect(trackingUrl('dhl_express', '   ')).toBeNull();
  });

  it('URL-encodes the number so a stray character cannot break the link', () => {
    expect(trackingUrl('dhl_express', '123 456')).toContain('tracking-id=123%20456');
  });
});
