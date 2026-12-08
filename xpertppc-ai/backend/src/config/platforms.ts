/**
 * Advertising platforms.
 *
 * Kept methodologically separate everywhere. A Google search CTR and a Meta
 * link CTR are both "clicks over impressions" and are not the same number:
 * one measures response to a typed query, the other response to an
 * interruption. Benchmarks, detection thresholds and recommendation copy are
 * all scoped by platform for that reason.
 */

export const PLATFORMS = ['google_ads', 'meta_ads'] as const;
export type Platform = (typeof PLATFORMS)[number];

/** Campaign types the dataset distinguishes. */
export const CAMPAIGN_TYPES = ['search', 'display', 'shopping', 'video', 'performance_max', 'social'] as const;
export type CampaignType = (typeof CAMPAIGN_TYPES)[number];

export type PlatformDefinition = {
  id: Platform;
  label: string;
  /** Route segment, so the URL and the registry cannot drift apart. */
  slug: 'google-ads' | 'meta-ads';
  /** Campaign types that can legitimately occur on this platform. */
  campaignTypes: readonly CampaignType[];
  /** The campaign type assumed when an export does not say. Null = assume nothing. */
  defaultCampaignType: CampaignType | null;
  /**
   * Account-level diagnostics a campaign-level export cannot show, named in
   * this platform's own words.
   *
   * Lives here because it is a fact about the platform, and because the two
   * places that print it — the analysis limitations and the grade's scope
   * note — were each carrying their own copy. Both said "Quality Score" and
   * "impression share" to Meta advertisers, for whom neither exists.
   */
  outOfScopeDiagnostics: string;
};

export const PLATFORM_DEFINITIONS: readonly PlatformDefinition[] = [
  {
    id: 'google_ads',
    label: 'Google Ads',
    slug: 'google-ads',
    campaignTypes: ['search', 'display', 'shopping', 'video', 'performance_max'],
    // A Google export does not state its campaign type in the columns we read,
    // and Search economics are not Display economics. We assume nothing.
    defaultCampaignType: null,
    outOfScopeDiagnostics:
      'search-term waste, Quality Score, impression share, ad strength, keyword-level performance',
  },
  {
    id: 'meta_ads',
    label: 'Meta Ads',
    slug: 'meta-ads',
    campaignTypes: ['social'],
    // Every Meta record in the dataset is `social`; there is no second value
    // to confuse it with, so this one is an identity, not an assumption.
    defaultCampaignType: 'social',
    outOfScopeDiagnostics:
      'creative-level performance, audience overlap, placement breakdown, frequency, ad set structure',
  },
];

const BY_ID = new Map(PLATFORM_DEFINITIONS.map((platform) => [platform.id, platform]));
const BY_SLUG = new Map(PLATFORM_DEFINITIONS.map((platform) => [platform.slug, platform]));

export function findPlatform(id: string | null | undefined): PlatformDefinition | null {
  return typeof id === 'string' ? BY_ID.get(id as Platform) ?? null : null;
}

export function platformFromSlug(slug: string | null | undefined): PlatformDefinition | null {
  return typeof slug === 'string' ? BY_SLUG.get(slug as PlatformDefinition['slug']) ?? null : null;
}

export function isKnownPlatform(id: string | null | undefined): id is Platform {
  return findPlatform(id) !== null;
}

export function supportsCampaignType(platform: Platform, campaignType: CampaignType): boolean {
  return findPlatform(platform)?.campaignTypes.includes(campaignType) ?? false;
}
