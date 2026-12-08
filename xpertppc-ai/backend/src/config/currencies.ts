/**
 * Currencies a user may state.
 *
 * Nothing here is derived from the market. The whole reason this list is
 * separate from `markets.ts` is that choosing Pakistan must not imply PKR:
 * cost benchmarks are published in USD, and comparing a rupee figure against
 * a dollar one produces a number that divides cleanly and means nothing.
 *
 * We do not convert. A conversion needs a rate and a date, and inventing
 * either would be the fabrication this product exists to avoid.
 */

export type CurrencyDefinition = {
  code: string;
  label: string;
  symbol: string;
};

export const CURRENCY_DEFINITIONS: readonly CurrencyDefinition[] = [
  { code: 'USD', label: 'US dollar', symbol: '$' },
  { code: 'PKR', label: 'Pakistani rupee', symbol: 'Rs' },
  { code: 'GBP', label: 'Pound sterling', symbol: '£' },
  { code: 'EUR', label: 'Euro', symbol: '€' },
  { code: 'AED', label: 'UAE dirham', symbol: 'AED' },
  { code: 'SAR', label: 'Saudi riyal', symbol: 'SAR' },
  { code: 'INR', label: 'Indian rupee', symbol: '₹' },
  { code: 'CAD', label: 'Canadian dollar', symbol: 'CA$' },
  { code: 'AUD', label: 'Australian dollar', symbol: 'A$' },
  { code: 'BDT', label: 'Bangladeshi taka', symbol: '৳' },
  { code: 'MYR', label: 'Malaysian ringgit', symbol: 'RM' },
  { code: 'ZAR', label: 'South African rand', symbol: 'R' },
];

const BY_CODE = new Map(CURRENCY_DEFINITIONS.map((currency) => [currency.code, currency]));

export function findCurrency(code: string | null | undefined): CurrencyDefinition | null {
  if (typeof code !== 'string') return null;
  return BY_CODE.get(code.trim().toUpperCase()) ?? null;
}

export function isKnownCurrency(code: string | null | undefined): boolean {
  return findCurrency(code) !== null;
}

/** Same money unit? Unknown on either side is NOT a match. */
export function sameCurrency(a: string | null | undefined, b: string | null | undefined): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  return a.trim().toUpperCase() === b.trim().toUpperCase();
}
