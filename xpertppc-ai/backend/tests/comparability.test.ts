import { describe, expect, it } from 'vitest';
import {
  COMPARABILITY_DIMENSIONS,
  COMPARABILITY_VERDICTS,
  assessComparability,
  assessRestOfAccountComparison,
  csvSide,
  type ComparabilityAssessment,
  type ComparabilityDimension,
  type ComparabilityRequest,
  type ComparabilitySide,
} from '../src/engines/comparability';
import { MONEY_METRICS, type MetricKey } from '../src/config';

/* ================================================================ *
 * Fixtures
 * ================================================================ */

/** Everything a CSV can carry for one campaign, and nothing it cannot. */
function csv(label: string, overrides: Partial<Parameters<typeof csvSide>[0]> = {}): ComparabilitySide {
  return csvSide({
    label,
    platform: 'google_ads',
    available: { impressions: true, clicks: true, cost: true, conversions: true, conversionValue: true },
    ...overrides,
  });
}

/**
 * A side as a future API adapter could describe it: every field filled.
 *
 * It exists to prove the module is not hard-wired to `limited`. If a richer
 * source cannot reach `accepted`, the CSV verdicts below are not honesty, they
 * are a constant.
 */
function api(label: string, overrides: Partial<ComparabilitySide> = {}): ComparabilitySide {
  return {
    label,
    source: 'platform_api',
    platform: 'google_ads',
    campaignType: 'search',
    objective: 'conversions',
    conversionDefinition: 'purchase, 30-day click, counted once',
    reportingPeriod: { start: '2026-01-01', end: '2026-01-31' },
    currency: 'USD',
    available: { impressions: true, clicks: true, cost: true, conversions: true, conversionValue: true },
    ...overrides,
  };
}

function dimensionOf(assessment: ComparabilityAssessment, dimension: ComparabilityDimension) {
  const found = assessment.dimensions.find((entry) => entry.dimension === dimension);
  if (!found) throw new Error(`no ${dimension} dimension in the assessment`);
  return found;
}

function internal(subject: ComparabilitySide, reference: ComparabilitySide, metric: MetricKey | null = 'cpa',
  extra: Partial<ComparabilityRequest> = {}): ComparabilityAssessment {
  return assessComparability({ subject, reference, metric, intent: 'internal', ...extra });
}

/* ================================================================ *
 * X1 — the shape of the answer
 * ================================================================ */

describe('every assessment answers all seven questions', () => {
  it('reports each dimension exactly once, in the published order', () => {
    const assessment = internal(csv('Brand'), csv('the rest of the account'), 'cpa', { sameSource: true });
    expect(assessment.dimensions.map((entry) => entry.dimension)).toEqual([...COMPARABILITY_DIMENSIONS]);
  });

  it('gives every dimension a verdict from the closed set and a sentence to print', () => {
    const assessment = internal(csv('Brand'), csv('Generic'), 'cpa', { sameSource: true });
    for (const entry of assessment.dimensions) {
      expect(COMPARABILITY_VERDICTS).toContain(entry.verdict);
      // A classification with no reason is a guess wearing a label.
      expect(entry.reason.length).toBeGreaterThan(20);
      expect(['match', 'mismatch', 'unknown', 'not_applicable']).toContain(entry.outcome);
    }
  });

  it('is pure: the same request yields the same assessment', () => {
    const request: ComparabilityRequest = {
      subject: csv('Brand'),
      reference: csv('the rest of the account'),
      metric: 'cpa',
      intent: 'internal',
      sameSource: true,
    };
    expect(JSON.stringify(assessComparability(request))).toBe(JSON.stringify(assessComparability(request)));
  });
});

/* ================================================================ *
 * X2 — what a campaign-level CSV genuinely cannot establish
 * ================================================================ */

describe('a campaign-level CSV comparison', () => {
  const assessment = assessRestOfAccountComparison({
    campaignLabel: 'Generic Search',
    platform: 'google_ads',
    metric: 'cpa',
    currency: 'USD',
    campaignAvailable: { cost: true, conversions: true },
    restAvailable: { cost: true, conversions: true },
  });

  it('is limited, never accepted — the export does not carry what acceptance would need', () => {
    expect(assessment.verdict).toBe('limited');
    expect(assessment.presentableAs).toBe('internal_comparison');
  });

  it('says the export does not state the objective, rather than assuming one is shared', () => {
    const objective = dimensionOf(assessment, 'objective');
    expect(objective.outcome).toBe('unknown');
    expect(objective.reason).toMatch(/the export does not state the campaign objective/i);
    // The rule in the spec, in the sentence the user reads.
    expect(objective.reason).toMatch(/nothing here assumes they share a goal/i);
  });

  it('says the export does not state the conversion definition', () => {
    const definition = dimensionOf(assessment, 'conversion_definition');
    expect(definition.outcome).toBe('unknown');
    expect(definition.reason).toMatch(/the export does not state the conversion action/i);
    expect(definition.reason).toMatch(/attribution window/i);
  });

  it('says the export does not state the campaign type', () => {
    expect(dimensionOf(assessment, 'campaign_type').outcome).toBe('unknown');
    expect(dimensionOf(assessment, 'campaign_type').reason).toMatch(/the export does not state the campaign type/i);
  });

  it('never silently fills a missing field: unknown is its own outcome, not a match', () => {
    for (const dimension of ['objective', 'conversion_definition', 'campaign_type'] as const) {
      expect(dimensionOf(assessment, dimension).outcome).not.toBe('match');
      expect(dimensionOf(assessment, dimension).subjectValue).toBeNull();
      expect(dimensionOf(assessment, dimension).referenceValue).toBeNull();
    }
  });

  it('carries every limit as a disclosure the report must print', () => {
    expect(assessment.disclosures.length).toBeGreaterThanOrEqual(3);
    for (const limited of assessment.dimensions.filter((entry) => entry.verdict === 'limited')) {
      expect(assessment.disclosures).toContain(limited.reason);
    }
  });

  it('hard-codes the four fields a CSV cannot have, so a caller cannot supply them', () => {
    const side = csvSide({ label: 'Brand', platform: 'google_ads', available: { cost: true } });
    expect(side.objective).toBeNull();
    expect(side.conversionDefinition).toBeNull();
    expect(side.source).toBe('campaign_csv');
  });
});

/* ================================================================ *
 * X3 — a richer source can earn acceptance
 * ================================================================ */

describe('a source that carries the fields', () => {
  it('is accepted when platform, type, objective, definition, period, currency and data all line up', () => {
    const assessment = internal(api('Brand Search'), api('Generic Search'), 'cpa');
    expect(assessment.verdict).toBe('accepted');
    expect(assessment.decidedBy).toBeNull();
    expect(assessment.disclosures).toEqual([]);
    expect(assessment.heuristics).toEqual([]);
    for (const entry of assessment.dimensions) {
      expect(['match', 'not_applicable']).toContain(entry.outcome);
    }
  });

  it('drops back to limited the moment one field goes unstated', () => {
    const assessment = internal(api('Brand Search', { objective: null }), api('Generic Search'), 'cpa');
    expect(assessment.verdict).toBe('limited');
    expect(assessment.decidedBy).toBe('objective');
    // The API's silence is reported as the API's, not as the user's export.
    expect(dimensionOf(assessment, 'objective').reason).toMatch(/the platform did not report/i);
  });
});

/* ================================================================ *
 * X4 — the rules that block a comparison outright
 * ================================================================ */

describe('currency', () => {
  it('never compares across currencies', () => {
    const assessment = internal(api('Brand', { currency: 'USD' }), api('Generic', { currency: 'PKR' }), 'cpa');
    expect(assessment.verdict).toBe('rejected');
    expect(assessment.decidedBy).toBe('currency');
    expect(assessment.presentableAs).toBe('nothing');
    expect(dimensionOf(assessment, 'currency').reason).toMatch(/do not convert between currencies/i);
  });

  it('treats the check as a hard constraint, not a threshold we chose', () => {
    const assessment = internal(api('Brand', { currency: 'USD' }), api('Generic', { currency: 'EUR' }), 'cpc');
    expect(dimensionOf(assessment, 'currency').kind).toBe('hard_constraint');
    expect(assessment.heuristics).toEqual([]);
  });

  it('does not apply to a metric that carries no currency', () => {
    for (const metric of ['ctr', 'conversionRate', 'roas'] as const) {
      expect(MONEY_METRICS).not.toContain(metric);
      const assessment = internal(api('Brand', { currency: 'USD' }), api('Generic', { currency: 'PKR' }), metric);
      expect(dimensionOf(assessment, 'currency').outcome).toBe('not_applicable');
      expect(assessment.verdict).toBe('accepted');
    }
  });

  it('is unknown, not matched, when neither side states one and they did not share a source', () => {
    const assessment = internal(csv('Brand', { currency: null }), csv('Generic', { currency: null }), 'cpa');
    expect(dimensionOf(assessment, 'currency').outcome).toBe('unknown');
    expect(assessment.verdict).toBe('limited');
  });

  it('accepts a shared unknown unit for a difference within one file, and says what that does not license', () => {
    const assessment = internal(csv('Brand', { currency: null }), csv('Generic', { currency: null }), 'cpa', {
      sameSource: true,
    });
    const currency = dimensionOf(assessment, 'currency');
    expect(currency.outcome).toBe('unknown');
    expect(currency.reason).toMatch(/same unit whatever it is/i);
    expect(currency.reason).toMatch(/cannot be set beside any figure from outside this file/i);
  });

  it('treats a money metric with no metric named as needing a currency anyway', () => {
    const assessment = internal(api('Brand', { currency: 'USD' }), api('Generic', { currency: 'PKR' }), null);
    expect(dimensionOf(assessment, 'currency').outcome).toBe('mismatch');
    expect(assessment.verdict).toBe('rejected');
  });
});

describe('reporting period', () => {
  it('never silently compares two different windows', () => {
    const assessment = internal(
      api('Brand', { reportingPeriod: { start: '2026-01-01', end: '2026-01-31' } }),
      api('Generic', { reportingPeriod: { start: '2025-12-01', end: '2025-12-31' } }),
      'cpa',
    );
    expect(assessment.verdict).toBe('rejected');
    expect(assessment.decidedBy).toBe('reporting_period');
    expect(dimensionOf(assessment, 'reporting_period').reason).toMatch(/seasonality/i);
  });

  it('matches two sides out of one export even when the file never names the window', () => {
    const assessment = internal(csv('Brand'), csv('Generic'), 'cpa', { sameSource: true });
    const period = dimensionOf(assessment, 'reporting_period');
    expect(period.outcome).toBe('match');
    expect(period.reason).toMatch(/same export/i);
    expect(period.reason).toMatch(/even though the file does not name it/i);
  });

  it('is unknown when two unnamed windows came from different places', () => {
    const assessment = internal(csv('Brand'), csv('Generic'), 'cpa');
    expect(dimensionOf(assessment, 'reporting_period').outcome).toBe('unknown');
    expect(dimensionOf(assessment, 'reporting_period').reason).toMatch(/not evidence about each other/i);
  });

  it('matches two sides that state the same window', () => {
    const assessment = internal(api('Brand'), api('Generic'), 'cpa');
    expect(dimensionOf(assessment, 'reporting_period').outcome).toBe('match');
    expect(dimensionOf(assessment, 'reporting_period').subjectValue).toBe('2026-01-01 to 2026-01-31');
  });
});

describe('platform', () => {
  it('refuses to compare a Google click with a Meta click', () => {
    const assessment = internal(api('Search', { platform: 'google_ads' }), api('Feed', { platform: 'meta_ads' }), 'ctr');
    expect(assessment.verdict).toBe('rejected');
    expect(assessment.decidedBy).toBe('platform');
    expect(dimensionOf(assessment, 'platform').reason).toMatch(/not measurements of one quantity/i);
  });
});

describe('objective and conversion definition', () => {
  it('rejects an outcome comparison across different objectives', () => {
    const assessment = internal(
      api('Awareness', { objective: 'awareness' }),
      api('Sales', { objective: 'conversions' }),
      'conversionRate',
    );
    expect(assessment.verdict).toBe('rejected');
    expect(dimensionOf(assessment, 'objective').reason).toMatch(/reporting the instruction it was given/i);
  });

  it('only limits a cost-of-traffic comparison across objectives, because one quantity is still being measured', () => {
    const assessment = internal(
      api('Awareness', { objective: 'awareness' }),
      api('Sales', { objective: 'conversions' }),
      'cpc',
    );
    expect(assessment.verdict).toBe('limited');
    expect(dimensionOf(assessment, 'objective').outcome).toBe('mismatch');
  });

  it('rejects a comparison between two different definitions of a conversion', () => {
    const assessment = internal(
      api('Leads', { conversionDefinition: 'form submission' }),
      api('Sales', { conversionDefinition: 'purchase' }),
      'cpa',
    );
    expect(assessment.verdict).toBe('rejected');
    expect(dimensionOf(assessment, 'conversion_definition').reason).toMatch(/counts of different events/i);
  });

  it('does not attach a conversion-definition caveat to a metric built from clicks', () => {
    const assessment = internal(
      csv('Brand', { campaignType: 'search' }),
      csv('Generic', { campaignType: 'search' }),
      'ctr',
      { sameSource: true },
    );
    const definition = dimensionOf(assessment, 'conversion_definition');
    expect(definition.outcome).toBe('not_applicable');
    expect(definition.verdict).toBe('accepted');
    // Click-through rate still cannot be accepted outright: the objective
    // behind each side is unknown, and that is the only limit left.
    expect(assessment.verdict).toBe('limited');
    expect(assessment.decidedBy).toBe('objective');
  });
});

/* ================================================================ *
 * X5 — an internal comparison is never an industry benchmark
 * ================================================================ */

describe('an internal comparison presented as an industry benchmark', () => {
  const assessment = assessComparability({
    subject: csv('Generic Search'),
    reference: csv('the rest of the account'),
    metric: 'cpa',
    intent: 'industry_benchmark',
    sameSource: true,
  });

  it('is rejected no matter how well the dimensions line up', () => {
    expect(assessment.verdict).toBe('rejected');
    expect(assessment.presentableAs).toBe('nothing');
  });

  it('says plainly that the figures come from the account being audited', () => {
    expect(assessment.reason).toMatch(/comes from the account being audited, not from published research/i);
    expect(assessment.reason).toMatch(/never as an industry benchmark/i);
  });

  it('names the reference, because that is the figure doing the pretending', () => {
    expect(assessment.reason).toContain('the rest of the account');
  });

  it('refuses even when every dimension is a clean match', () => {
    const clean = assessComparability({
      subject: api('Brand'),
      reference: api('Generic'),
      metric: 'cpa',
      intent: 'industry_benchmark',
    });
    expect(clean.dimensions.every((entry) => entry.outcome === 'match' || entry.outcome === 'not_applicable')).toBe(true);
    expect(clean.verdict).toBe('rejected');
  });

  it('allows the claim when the reference actually is a benchmark record', () => {
    const benchmarked = assessComparability({
      subject: api('Brand'),
      reference: { ...api('US dental search median'), source: 'benchmark_dataset' },
      metric: 'cpa',
      intent: 'industry_benchmark',
    });
    expect(benchmarked.verdict).toBe('accepted');
    expect(benchmarked.presentableAs).toBe('industry_benchmark');
  });
});

/* ================================================================ *
 * X6 — missing data is not a weak comparison, it is no comparison
 * ================================================================ */

describe('data completeness', () => {
  it('rejects a comparison whose metric cannot be formed on one side', () => {
    const assessment = internal(
      api('Brand', { available: { cost: true, conversions: true } }),
      api('Generic', { available: { cost: true } }),
      'cpa',
    );
    expect(assessment.verdict).toBe('rejected');
    expect(assessment.decidedBy).toBe('data_completeness');
    expect(dimensionOf(assessment, 'data_completeness').reason).toMatch(/not a figure of zero/i);
  });

  it('names the inputs the metric divides, per side', () => {
    const assessment = internal(
      api('Brand', { available: { clicks: true } }),
      api('Generic', { available: { impressions: true, clicks: true } }),
      'ctr',
    );
    expect(dimensionOf(assessment, 'data_completeness').subjectValue).toBe('impressions');
    expect(dimensionOf(assessment, 'data_completeness').referenceValue).toBeNull();
  });

  it('cannot check completeness when no metric was named, and says so instead of passing', () => {
    const assessment = internal(api('Brand'), api('Generic'), null);
    expect(dimensionOf(assessment, 'data_completeness').outcome).toBe('unknown');
    expect(assessment.verdict).not.toBe('accepted');
  });
});

/* ================================================================ *
 * X7 — heuristics are labelled, never passed off as measurements
 * ================================================================ */

describe('thresholds are labelled by kind', () => {
  it('names the campaign-type rule as ours, because it is', () => {
    const assessment = internal(
      api('Search', { campaignType: 'search' }),
      api('Display', { campaignType: 'display' }),
      'cpc',
    );
    expect(dimensionOf(assessment, 'campaign_type').kind).toBe('internal_heuristic');
    expect(assessment.heuristics.join(' ')).toMatch(/chosen by us/i);
    // It limits rather than blocks: the comparison is worth showing, labelled.
    expect(assessment.verdict).toBe('limited');
  });

  it('claims no heuristic where the rule is structural', () => {
    for (const dimension of ['platform', 'objective', 'conversion_definition', 'reporting_period', 'currency'] as const) {
      const assessment = internal(api('Brand'), api('Generic'), 'cpa');
      expect(dimensionOf(assessment, dimension).kind).not.toBe('internal_heuristic');
    }
  });
});

/* ================================================================ *
 * X8 — the integration point, as detection would call it
 * ================================================================ */

describe('the rest-of-account helper', () => {
  it('settles period and currency from shared provenance, and still stops at limited', () => {
    const assessment = assessRestOfAccountComparison({
      campaignLabel: 'Shopping - All Products',
      platform: 'meta_ads',
      metric: 'cpc',
      currency: 'PKR',
      campaignAvailable: { cost: true, clicks: true },
      restAvailable: { cost: true, clicks: true },
    });

    expect(dimensionOf(assessment, 'reporting_period').outcome).toBe('match');
    expect(dimensionOf(assessment, 'currency').outcome).toBe('match');
    expect(dimensionOf(assessment, 'platform').outcome).toBe('match');
    expect(dimensionOf(assessment, 'data_completeness').outcome).toBe('match');
    // And the two the file cannot answer keep it at limited.
    expect(assessment.verdict).toBe('limited');
    expect(assessment.decidedBy).toBe('campaign_type');
  });

  it('rejects when the campaign has no figure for the metric being compared', () => {
    const assessment = assessRestOfAccountComparison({
      campaignLabel: 'Brand',
      platform: 'google_ads',
      metric: 'roas',
      currency: 'USD',
      campaignAvailable: { cost: true },
      restAvailable: { cost: true, conversionValue: true },
    });
    expect(assessment.verdict).toBe('rejected');
  });

  it('accepts a campaign type only when something outside the CSV established it', () => {
    const assessment = assessRestOfAccountComparison({
      campaignLabel: 'Brand',
      platform: 'google_ads',
      metric: 'cpc',
      currency: 'USD',
      campaignType: 'search',
      restCampaignType: 'search',
      campaignAvailable: { cost: true, clicks: true },
      restAvailable: { cost: true, clicks: true },
    });
    expect(dimensionOf(assessment, 'campaign_type').outcome).toBe('match');
    // Objective and conversion definition are still not in any CSV.
    expect(assessment.verdict).toBe('limited');
    expect(assessment.decidedBy).toBe('objective');
  });
});
