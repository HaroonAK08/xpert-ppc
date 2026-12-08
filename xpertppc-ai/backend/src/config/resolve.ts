/**
 * One gate every analysis passes through.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE RULE
 * ──────────────────────────────────────────────────────────────────────────
 * An invalid selection is REJECTED. It is never quietly replaced with a
 * working one. The previous behaviour — coerce an unknown market to
 * `global_us`, coerce an unknown industry to null — meant a typo in an API
 * call produced a confident report about a market the caller had not asked
 * for, with nothing in the output saying so.
 *
 * The distinction this file keeps:
 *   - NOT SUPPLIED  → a supported state. Industry and currency may genuinely
 *                     be unknown; the report says so and carries on.
 *   - SUPPLIED BUT WRONG → an error. We do not guess what was meant.
 *
 * Whatever comes out of here is the configuration for the whole request:
 * parsing, benchmarking, detection, grading, report metadata and the PDF all
 * read the same object. Nothing downstream re-derives any of it.
 */

import { findCurrency } from './currencies';
import { benchmarkKeyFor, findIndustry, findSubcategory, type IndustryDefinition } from './industries';
import { findMarket, type Market } from './markets';
import { findPlatform, supportsCampaignType, type CampaignType, type Platform } from './platforms';

export type ConfigurationField =
  | 'platform'
  | 'market'
  | 'industry'
  | 'subcategory'
  | 'currency'
  | 'campaignType'
  | 'reportingPeriod';

export type ConfigurationIssue = {
  field: ConfigurationField;
  code: string;
  /** Written for the person who filled the form, not for a log. */
  message: string;
};

export type ConfigurationInput = {
  platform?: unknown;
  market?: unknown;
  industry?: unknown;
  subcategory?: unknown;
  currency?: unknown;
  campaignType?: unknown;
  reportingPeriod?: unknown;
};

export type ResolvedConfiguration = {
  platform: Platform;
  platformLabel: string;
  market: Market;
  marketLabel: string;
  industry: { id: string; label: string } | null;
  subcategory: { id: string; label: string } | null;
  /**
   * The dataset slug the benchmark engine may query, or null when the
   * selection does not address one. Null here is the ONLY way an analysis
   * runs without an industry key — there is no fallback slug.
   */
  benchmarkKey: string | null;
  campaignType: CampaignType | null;
  currency: string | null;
  reportingPeriod: string | null;
  /** Non-blocking. The report is required to surface these. */
  notices: ConfigurationIssue[];
};

export type ConfigurationResult =
  | { ok: true; config: ResolvedConfiguration }
  | { ok: false; issues: ConfigurationIssue[] };

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function resolveConfiguration(input: ConfigurationInput): ConfigurationResult {
  const issues: ConfigurationIssue[] = [];
  const notices: ConfigurationIssue[] = [];

  // ── platform ────────────────────────────────────────────────────────────
  const platform = findPlatform(text(input.platform));
  if (!platform) {
    issues.push({
      field: 'platform',
      code: 'platform_unsupported',
      message: 'Choose a supported advertising platform. This tool analyses Google Ads and Meta Ads exports.',
    });
  }

  // ── market ──────────────────────────────────────────────────────────────
  const marketValue = text(input.market);
  const market = findMarket(marketValue);
  if (!market) {
    issues.push({
      field: 'market',
      code: marketValue === null ? 'market_missing' : 'market_unsupported',
      message:
        marketValue === null
          ? 'Select the market this account advertises in. It is not inferred from the file.'
          : `“${marketValue}” is not a market this tool supports. Benchmarks are never borrowed across markets, so an unsupported one cannot be approximated.`,
    });
  }

  // ── industry and subcategory ────────────────────────────────────────────
  const industryValue = text(input.industry);
  let industry: IndustryDefinition | null = null;
  let subcategoryId: string | null = null;
  let subcategoryLabel: string | null = null;

  if (industryValue === null) {
    notices.push({
      field: 'industry',
      code: 'industry_not_selected',
      message:
        'No industry was selected. Your own figures are still calculated, but no industry comparison can be made — only a cross-industry figure would be available, and it is not shown under an industry heading.',
    });
  } else {
    industry = findIndustry(industryValue);
    if (!industry) {
      issues.push({
        field: 'industry',
        code: 'industry_unsupported',
        message: `“${industryValue}” is not an industry in this tool’s taxonomy. Pick one from the list, or leave it unselected — it will not be matched to an approximate category.`,
      });
    } else if (industry.subcategories.length > 0) {
      // The parent has no benchmark key, by design. See industries.ts.
      const subcategoryValue = text(input.subcategory) ?? industryValue;
      const subcategory = findSubcategory(industry, subcategoryValue);
      if (!subcategory) {
        issues.push({
          field: 'subcategory',
          code: 'subcategory_required',
          message: `${industry.label} covers business models whose economics differ too much to share one benchmark. Choose ${industry.subcategories
            .map((entry) => `“${entry.label}”`)
            .join(' or ')}.`,
        });
      } else {
        subcategoryId = subcategory.id;
        subcategoryLabel = subcategory.label;
      }
    } else if (text(input.subcategory) !== null) {
      issues.push({
        field: 'subcategory',
        code: 'subcategory_unsupported',
        message: `${industry.label} has no subcategories. Remove the subcategory and try again.`,
      });
    }
  }

  // ── currency ────────────────────────────────────────────────────────────
  const currencyValue = text(input.currency);
  let currency: string | null = null;
  if (currencyValue === null) {
    notices.push({
      field: 'currency',
      code: 'currency_not_stated',
      message:
        'No currency was stated. Cost figures are shown exactly as the file reports them and are not compared against cost benchmarks, which are published in US dollars.',
    });
  } else {
    const match = findCurrency(currencyValue);
    if (!match) {
      issues.push({
        field: 'currency',
        code: 'currency_unsupported',
        message: `“${currencyValue}” is not a currency code this tool recognises. Use a three-letter code such as USD or PKR, or leave it blank.`,
      });
    } else {
      currency = match.code;
    }
  }

  // ── campaign type ───────────────────────────────────────────────────────
  const campaignTypeValue = text(input.campaignType);
  let campaignType: CampaignType | null = platform?.defaultCampaignType ?? null;
  if (campaignTypeValue !== null) {
    const candidate = campaignTypeValue.toLowerCase().replace(/[\s-]+/g, '_') as CampaignType;
    if (!platform || !supportsCampaignType(platform.id, candidate)) {
      issues.push({
        field: 'campaignType',
        code: 'campaign_type_unsupported',
        message: `“${campaignTypeValue}” is not a campaign type${platform ? ` ${platform.label} runs` : ''}. Search and Display economics differ, so one cannot stand in for the other.`,
      });
    } else {
      campaignType = candidate;
    }
  }

  if (issues.length > 0 || !platform || !market) {
    return { ok: false, issues };
  }

  const benchmarkKey = industry ? benchmarkKeyFor(subcategoryId ?? industry.id) : null;

  return {
    ok: true,
    config: {
      platform: platform.id,
      platformLabel: platform.label,
      market: market.id,
      marketLabel: market.label,
      industry: industry ? { id: industry.id, label: industry.label } : null,
      subcategory: subcategoryId && subcategoryLabel ? { id: subcategoryId, label: subcategoryLabel } : null,
      benchmarkKey,
      campaignType,
      currency,
      reportingPeriod: text(input.reportingPeriod),
      notices,
    },
  };
}

/** One line naming the configuration, for the report header and for logs. */
export function describeConfiguration(config: ResolvedConfiguration): string {
  const parts = [config.platformLabel, config.marketLabel];
  if (config.subcategory) parts.push(`${config.industry?.label} — ${config.subcategory.label}`);
  else if (config.industry) parts.push(config.industry.label);
  else parts.push('industry not specified');
  parts.push(config.currency ?? 'currency not stated');
  return parts.join(' · ');
}

/**
 * The analysis context, derived from a resolved configuration.
 *
 * Deliberately a straight projection with no lookups of its own: every label
 * here was decided at resolution time. When each layer looked up its own
 * label, the form, the report and the PDF could print three different names
 * for one selection.
 */
export function toAuditContext(config: ResolvedConfiguration): {
  platform: Platform;
  platformLabel: string;
  market: Market;
  marketLabel: string;
  industry: string | null;
  industryLabel: string | null;
  subcategory: string | null;
  subcategoryLabel: string | null;
  benchmarkKey: string | null;
  campaignType: CampaignType | null;
  currency: string | null;
  currencySource: 'user' | 'csv' | null;
  reportingPeriod: string | null;
} {
  return {
    platform: config.platform,
    platformLabel: config.platformLabel,
    market: config.market,
    marketLabel: config.marketLabel,
    industry: config.industry?.id ?? null,
    industryLabel: config.industry?.label ?? null,
    subcategory: config.subcategory?.id ?? null,
    subcategoryLabel: config.subcategory?.label ?? null,
    benchmarkKey: config.benchmarkKey,
    campaignType: config.campaignType,
    currency: config.currency,
    // The assembler may upgrade this to 'csv' if the export states one and the
    // uploader did not. It never invents a currency to put here.
    currencySource: config.currency === null ? null : 'user',
    reportingPeriod: config.reportingPeriod,
  };
}
