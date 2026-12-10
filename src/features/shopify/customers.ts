import { CUSTOMER_CSV_HEADERS } from './types';
import { encodeCsvDocument } from './csv';
import { toMajorUnits, currencyDecimals } from '../../money';
import type { CustomerRow } from './db';

/**
 * minshop customer rows → Shopify official customer CSV.
 *
 * Official column set (see types.ts / docs/shopify-data-mapping.md):
 * First Name, Last Name, Email (required), Accepts Email Marketing, the
 * Default Address block, Phone, Accepts SMS Marketing, Total Spent,
 * Total Orders, Note, Tax Exempt, Tags.
 *
 * minshop collects no consent records, so the marketing-consent columns
 * carry the stored value when present, else blank — Shopify treats a blank
 * as "no consent", which is the privacy-safe default. No customer passwords
 * or payment data are ever part of this export (minshop does not store any).
 */

/**
 * "Total Spent" is the one money column in this file, and it must be written in
 * MAJOR units (19.99) like every other Shopify import column — so it goes
 * through the shared minor→major helper rather than a `/100`, which would be
 * wrong for JPY (no decimals) and BHD (three).
 */
function spentTotal(c: CustomerRow, currency: string): string {
  if (c.total_spent_cents == null) return '';
  return toMajorUnits(c.total_spent_cents, currency).toFixed(currencyDecimals(currency));
}

function consent(value: string | null | undefined): string {
  if (value === 'yes') return 'yes';
  if (value === 'no') return 'no';
  return '';
}

export function customerToCsvRow(c: CustomerRow, currency = 'USD'): string[] {
  return [
    c.first_name ?? '',
    c.last_name ?? '',
    c.email,
    consent(c.accepts_email_marketing),
    c.company ?? '',
    c.address1 ?? '',
    c.address2 ?? '',
    c.city ?? '',
    c.province_code ?? '',
    c.country_code ?? '',
    c.zip ?? '',
    c.phone ?? '',
    c.phone ?? '',
    consent(c.accepts_sms_marketing),
    '',
    spentTotal(c, currency),
    c.total_orders != null ? String(c.total_orders) : '',
    c.note ?? '',
    '',
    c.tags ?? '',
  ];
}

export function encodeCustomersCsv(
  customers: CustomerRow[],
  currency = 'USD',
): string {
  return encodeCsvDocument(
    CUSTOMER_CSV_HEADERS.map((h) => h),
    customers.map((c) => customerToCsvRow(c, currency)),
    // Unguarded indices: names (0,1), email (2), both phone columns (11,12)
    // and the export-only totals (15,16). A `'` prefix there would import as
    // literal text — an international phone such as +14155550123 is normal
    // data, not a formula. Every OTHER column, including the free-text Note
    // and Tags, keeps the formula guard: those are the fields a merchant can
    // paste `=HYPERLINK(...)` into.
    { unguarded: [0, 1, 2, 11, 12, 15, 16] },
  );
}
