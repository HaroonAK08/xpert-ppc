/**
 * The industry taxonomy. ONE list, used by the form, the API, the benchmark
 * engine and the report.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY EVERY ENTRY HERE EXISTS
 * ──────────────────────────────────────────────────────────────────────────
 * Each `benchmarkKey` is a slug the shipped dataset actually carries. The
 * taxonomy used to hold 13 hand-written slugs while the dataset held 24, with
 * no mechanism keeping them in step. Two things followed from that:
 *
 *   1. `automotive` was selectable and had no record. The matching cascade
 *      relaxed to its `platform_market` tier and answered with the
 *      cross-industry figure, which the report then displayed under an
 *      "Automotive" heading. The number was real; the label was a lie.
 *   2. Twelve verticals that DO have data — pets, apparel, beauty, furniture
 *      and others — could not be selected at all, so their users silently
 *      received the cross-industry figure too.
 *
 * `assertTaxonomyMatchesDataset` in the test suite now fails the build if a
 * `benchmarkKey` stops existing in the dataset, or a dataset slug stops being
 * reachable from this list.
 *
 * SUBCATEGORIES exist where one label would cover materially different
 * businesses. A dealership sells a PKR 4,000,000 vehicle after months of
 * consideration; a workshop sells a PKR 8,000 brake job this afternoon. Their
 * cost per acquisition is not the same quantity, and the published research
 * separates them. So we make the user separate them too rather than average
 * two unlike things into one number that describes neither.
 */

export type IndustrySubcategory = {
  /** Dataset slug. Must exist in the benchmark records. */
  id: string;
  label: string;
  /** Why this is split out. Shown in the UI so the choice is answerable. */
  distinction: string;
};

export type IndustryDefinition = {
  id: string;
  label: string;
  /** Spellings accepted from a form, an API caller or a CSV. Lowercased. */
  aliases: readonly string[];
  /**
   * Dataset slug for this industry, or null when a subcategory is required.
   * Null is NOT "no data" — it means the data is one level down.
   */
  benchmarkKey: string | null;
  subcategories: readonly IndustrySubcategory[];
};

/** The slug carrying cross-industry aggregates ("all verticals"). */
export const OTHER_INDUSTRY_ID = 'other';

export const INDUSTRY_DEFINITIONS: readonly IndustryDefinition[] = [
  {
    id: 'animals-pets',
    label: 'Animals & Pets',
    aliases: ['pets', 'pet', 'pet-care', 'veterinary', 'vet', 'vets', 'animal', 'animals', 'pet-grooming'],
    benchmarkKey: 'animals-pets',
    subcategories: [],
  },
  {
    id: 'apparel-fashion-jewelry',
    label: 'Apparel, Fashion & Jewellery',
    aliases: ['apparel', 'fashion', 'clothing', 'clothes', 'jewelry', 'jewellery', 'fashion-retail', 'footwear', 'accessories'],
    benchmarkKey: 'apparel-fashion-jewelry',
    subcategories: [],
  },
  {
    id: 'arts-entertainment',
    label: 'Arts & Entertainment',
    aliases: ['arts', 'entertainment', 'events', 'music', 'theatre', 'theater', 'cinema', 'gallery', 'museum'],
    benchmarkKey: 'arts-entertainment',
    subcategories: [],
  },
  {
    id: 'automotive',
    label: 'Automotive',
    aliases: ['auto', 'car', 'cars', 'motors', 'vehicle', 'vehicles'],
    // No parent-level key on purpose. See the header note.
    benchmarkKey: null,
    subcategories: [
      {
        id: 'automotive-for-sale',
        label: 'Vehicle sales (dealerships, listings)',
        distinction: 'Selling vehicles. High value, long consideration, few conversions per month.',
      },
      {
        id: 'automotive-repair-service-parts',
        label: 'Repair, servicing & parts',
        distinction: 'Servicing vehicles. Lower value, urgent intent, many conversions per month.',
      },
    ],
  },
  {
    id: 'b2b-services',
    label: 'B2B Services',
    aliases: ['b2b', 'business-services', 'saas', 'software', 'technology', 'tech', 'it-services', 'agency', 'consulting', 'professional-services'],
    benchmarkKey: 'b2b-services',
    subcategories: [],
  },
  {
    id: 'beauty-personal-care',
    label: 'Beauty & Personal Care',
    aliases: ['beauty', 'salon', 'spa', 'barber', 'cosmetics', 'skincare', 'hair', 'nails', 'personal-care'],
    benchmarkKey: 'beauty-personal-care',
    subcategories: [],
  },
  {
    id: 'career-employment',
    label: 'Career & Employment',
    aliases: ['careers', 'employment', 'jobs', 'recruitment', 'recruiting', 'staffing', 'hr', 'hiring'],
    benchmarkKey: 'career-employment',
    subcategories: [],
  },
  {
    id: 'dental',
    label: 'Dental',
    aliases: ['dentist', 'dentists', 'dentistry', 'dental-clinic', 'orthodontics', 'orthodontist'],
    benchmarkKey: 'dental',
    subcategories: [],
  },
  {
    id: 'ecommerce',
    label: 'E-commerce & Retail',
    aliases: ['e-commerce', 'retail', 'online-store', 'shop', 'store', 'd2c', 'dtc', 'marketplace'],
    benchmarkKey: 'ecommerce',
    subcategories: [],
  },
  {
    id: 'education',
    label: 'Education & Training',
    aliases: ['edtech', 'school', 'schools', 'university', 'college', 'training', 'courses', 'tutoring', 'academy'],
    benchmarkKey: 'education',
    subcategories: [],
  },
  {
    id: 'finance-insurance',
    label: 'Finance & Insurance',
    aliases: ['finance', 'financial', 'financial-services', 'insurance', 'banking', 'bank', 'fintech', 'loans', 'mortgage', 'takaful'],
    benchmarkKey: 'finance-insurance',
    subcategories: [],
  },
  {
    id: 'furniture',
    label: 'Furniture & Home Furnishing',
    aliases: ['home-furnishing', 'furnishings', 'interiors', 'home-decor', 'decor'],
    benchmarkKey: 'furniture',
    subcategories: [],
  },
  {
    id: 'health-fitness',
    label: 'Health & Fitness',
    aliases: ['fitness', 'gym', 'gyms', 'wellness', 'yoga', 'nutrition', 'personal-training'],
    benchmarkKey: 'health-fitness',
    subcategories: [],
  },
  {
    id: 'healthcare',
    label: 'Healthcare & Medical',
    aliases: ['health', 'medical', 'clinic', 'hospital', 'physician', 'doctor', 'pharma', 'pharmacy', 'diagnostics'],
    benchmarkKey: 'healthcare',
    subcategories: [],
  },
  {
    id: 'home-services',
    label: 'Home Services',
    aliases: ['home-improvement', 'hvac', 'plumbing', 'plumber', 'electrician', 'roofing', 'contractor', 'cleaning-services', 'pest-control', 'landscaping', 'solar'],
    benchmarkKey: 'home-services',
    subcategories: [],
  },
  {
    id: 'industrial-commercial',
    label: 'Industrial & Commercial',
    aliases: ['industrial', 'manufacturing', 'commercial', 'construction', 'logistics', 'wholesale', 'machinery'],
    benchmarkKey: 'industrial-commercial',
    subcategories: [],
  },
  {
    id: 'legal-services',
    label: 'Legal Services',
    aliases: ['legal', 'law', 'law-firm', 'lawyer', 'attorney', 'solicitor', 'advocate'],
    benchmarkKey: 'legal-services',
    subcategories: [],
  },
  {
    id: 'personal-services',
    label: 'Personal Services',
    aliases: ['photography', 'photographer', 'laundry', 'tailoring', 'event-planning', 'wedding', 'cleaning'],
    benchmarkKey: 'personal-services',
    subcategories: [],
  },
  {
    id: 'real-estate',
    label: 'Real Estate',
    aliases: ['realestate', 'property', 'realtor', 'realty', 'property-developer', 'housing', 'lettings'],
    benchmarkKey: 'real-estate',
    subcategories: [],
  },
  {
    id: 'restaurants-food',
    label: 'Restaurants & Food',
    aliases: ['restaurant', 'restaurants', 'food', 'food-delivery', 'cafe', 'coffee', 'catering', 'qsr', 'fnb', 'dining', 'food-services', 'bakery'],
    benchmarkKey: 'restaurants-food',
    subcategories: [],
  },
  {
    id: 'sports-recreation',
    label: 'Sports & Recreation',
    aliases: ['sports', 'recreation', 'leisure', 'outdoor', 'adventure', 'sports-club'],
    benchmarkKey: 'sports-recreation',
    subcategories: [],
  },
  {
    id: 'travel',
    label: 'Travel & Hospitality',
    aliases: ['hospitality', 'hotel', 'hotels', 'tourism', 'airline', 'tours', 'travel-agency', 'umrah', 'hajj'],
    benchmarkKey: 'travel',
    subcategories: [],
  },
  {
    id: OTHER_INDUSTRY_ID,
    label: 'Other / cross-industry',
    aliases: ['all', 'all-industries', 'general', 'unknown', 'none', 'cross-industry', 'average', 'misc'],
    benchmarkKey: OTHER_INDUSTRY_ID,
    subcategories: [],
  },
];

/**
 * Loose normaliser for user input. Exported because a record slug and a query
 * slug must pass through the SAME one, or `Real Estate` and `real-estate` miss
 * each other silently.
 */
export function normalizeIndustryId(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/&/g, ' and ')
    .replace(/[\s_/\\]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return slug.length > 0 ? slug : null;
}

const BY_ID = new Map<string, IndustryDefinition>();
const BY_ALIAS = new Map<string, IndustryDefinition>();
const SUBCATEGORY_BY_ID = new Map<string, { industry: IndustryDefinition; subcategory: IndustrySubcategory }>();

for (const industry of INDUSTRY_DEFINITIONS) {
  BY_ID.set(industry.id, industry);
  for (const alias of industry.aliases) {
    const normalised = normalizeIndustryId(alias);
    // First definition wins, so an alias can never belong to two industries.
    if (normalised && !BY_ALIAS.has(normalised) && !BY_ID.has(normalised)) BY_ALIAS.set(normalised, industry);
  }
  for (const subcategory of industry.subcategories) {
    SUBCATEGORY_BY_ID.set(subcategory.id, { industry, subcategory });
  }
}

/**
 * Resolve any reasonable spelling to a taxonomy entry, or null.
 *
 * Returns null rather than falling back to `other`: "we do not recognise this"
 * and "this is explicitly cross-industry" are different facts, and the caller
 * needs to be able to tell the user which one happened.
 */
export function findIndustry(value: string | null | undefined): IndustryDefinition | null {
  const normalised = normalizeIndustryId(value);
  if (!normalised) return null;
  const direct = BY_ID.get(normalised) ?? BY_ALIAS.get(normalised);
  if (direct) return direct;
  // A subcategory id addresses its parent industry.
  return SUBCATEGORY_BY_ID.get(normalised)?.industry ?? null;
}

export function findSubcategory(
  industry: IndustryDefinition,
  value: string | null | undefined,
): IndustrySubcategory | null {
  const normalised = normalizeIndustryId(value);
  if (!normalised) return null;
  return industry.subcategories.find((entry) => entry.id === normalised) ?? null;
}

export function isKnownIndustry(value: string | null | undefined): boolean {
  return findIndustry(value) !== null;
}

/** Canonical industry id for free text, or null when unrecognised. */
export function resolveIndustryId(value: string | null | undefined): string | null {
  const normalised = normalizeIndustryId(value);
  if (!normalised) return null;
  // A subcategory keeps its own identity — it is the benchmark key.
  if (SUBCATEGORY_BY_ID.has(normalised)) return normalised;
  return findIndustry(normalised)?.id ?? null;
}

/**
 * The slug the benchmark engine should query for a given selection.
 * Null means "this selection does not address a dataset key" — either the
 * industry is unknown, or it needs a subcategory that was not supplied.
 */
export function benchmarkKeyFor(
  industryValue: string | null | undefined,
  subcategoryValue?: string | null,
): string | null {
  const normalised = normalizeIndustryId(industryValue);
  if (normalised && SUBCATEGORY_BY_ID.has(normalised)) return normalised;

  const industry = findIndustry(industryValue);
  if (!industry) return null;
  if (industry.subcategories.length > 0) {
    return findSubcategory(industry, subcategoryValue)?.id ?? null;
  }
  return industry.benchmarkKey;
}

export function requiresSubcategory(industryValue: string | null | undefined): boolean {
  return (findIndustry(industryValue)?.subcategories.length ?? 0) > 0;
}

/** Every dataset slug this taxonomy can reach. Used by the drift test. */
export function reachableBenchmarkKeys(): string[] {
  const keys = new Set<string>();
  for (const industry of INDUSTRY_DEFINITIONS) {
    if (industry.benchmarkKey) keys.add(industry.benchmarkKey);
    for (const subcategory of industry.subcategories) keys.add(subcategory.id);
  }
  return [...keys].sort();
}

/** For dropdowns: alphabetical by label, `other` last. */
export function industryOptions(): Array<{
  id: string;
  label: string;
  subcategories: Array<{ id: string; label: string; distinction: string }>;
}> {
  return [...INDUSTRY_DEFINITIONS]
    .sort((a, b) => {
      if (a.id === OTHER_INDUSTRY_ID) return 1;
      if (b.id === OTHER_INDUSTRY_ID) return -1;
      return a.label.localeCompare(b.label);
    })
    .map((industry) => ({
      id: industry.id,
      label: industry.label,
      subcategories: industry.subcategories.map((subcategory) => ({ ...subcategory })),
    }));
}
