/**
 * Compatibility shim.
 *
 * The industry taxonomy now lives in `src/config/industries.ts`, with the form,
 * the API and the benchmark engine all reading it. This file used to hold a
 * second, shorter list — 13 slugs against the dataset's 24 — and nothing kept
 * the two in step. `automotive` was selectable here with no record behind it,
 * so the matching cascade quietly answered with the cross-industry figure and
 * the report printed it under an Automotive heading.
 *
 * Kept only so existing imports keep resolving. New code should import from
 * `../config`.
 */

export {
  INDUSTRY_DEFINITIONS as INDUSTRIES,
  OTHER_INDUSTRY_ID as OTHER_INDUSTRY_SLUG,
  normalizeIndustryId as normalizeIndustrySlug,
  findIndustry,
  isKnownIndustry,
  resolveIndustryId as resolveIndustrySlug,
  benchmarkKeyFor,
  requiresSubcategory,
  reachableBenchmarkKeys,
  industryOptions,
} from '../config';
export type { IndustryDefinition as Industry, IndustrySubcategory } from '../config';

import { INDUSTRY_DEFINITIONS } from '../config';

/** @deprecated Use `reachableBenchmarkKeys()` — a parent with subcategories has no key of its own. */
export function industrySlugs(): string[] {
  return INDUSTRY_DEFINITIONS.map((industry) => industry.id);
}
