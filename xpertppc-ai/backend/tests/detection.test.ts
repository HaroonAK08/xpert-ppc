import { describe, expect, it } from 'vitest';
import {
  CONFIDENCE_SOLID_SAMPLE_MULTIPLE,
  CONFIDENCE_STRONG_SAMPLE_MULTIPLE,
  CAUSAL_LIMITS,
  DETECTION_CODES,
  DETECTION_FINDING_GROUPS,
  DETECTION_RECOMMENDATION_CODES,
  DETECTION_RULES,
  DETECTION_RULE_BY_CODE,
  DETECTION_RULE_METRICS,
  DETECTION_RULE_REGISTRY,
  DETECTION_SUPPRESSIONS,
  DETECTION_THRESHOLDS,
  DETECTION_THRESHOLD_KIND_COUNTS,
  EVIDENCE_DERIVATIONS,
  PLATFORM_VOCABULARY,
  RULE_REGISTRY_VERSION,
  accountStats,
  applySuppressions,
  assessConfidence,
  buildDetectionInput,
  campaignStats,
  comparePerformance,
  confidenceFor,
  detectFindings,
  normalizeFindings,
  runRule,
  zeroClickProbability,
  type DetectionCode,
  type DetectionContext,
} from '../src/engines/detection';
import { parseReport } from '../src/engines/parse-report';
import {
  FINDING_TO_RECOMMENDATION,
  RECOMMENDATION_LIBRARY,
  foreignMetricName,
  foreignPlatformTerm,
} from '../src/engines/recommendations';
import { METRICS, PLATFORMS, type Platform } from '../src/config';
import {
  CONFIDENCE_LEVELS,
  FINDING_CATEGORIES,
  THRESHOLD_KINDS,
  SEVERITIES,
  type Finding,
  type SupportingSignal,
} from '../src/contracts/audit';

function csv(...lines: string[]): string {
  return lines.join('\n') + '\n';
}

/**
 * Detection cannot run without knowing the platform — the vocabulary of every
 * finding depends on it — so every helper here states one.
 */
function context(overrides: Partial<DetectionContext> = {}): DetectionContext {
  return { platform: 'google_ads', ...overrides };
}

function detect(text: string, overrides: Partial<DetectionContext> = {}): Finding[] {
  return detectFindings(parseReport(text), context(overrides));
}

function fire(code: DetectionCode, text: string, overrides: Partial<DetectionContext> = {}): Finding[] {
  return runRule(code, parseReport(text), context(overrides));
}

function codes(findings: { code: string }[]): string[] {
  return findings.map((finding) => finding.code);
}

function evidenceValue(finding: Finding | undefined, label: string): string | undefined {
  return finding?.evidence.find((item) => item.label === label)?.value;
}

/**
 * The regression fixture. Unweighted mean of the two campaign CTRs is 2.90%;
 * the real account CTR is 576 / 17,888 = 3.22%; and the rest of the account,
 * seen from Generic, is Brand's 476 / 10,888 = 4.37%.
 */
const REGRESSION = csv(
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Generic,7000,100,400.00,0,0.00',
  'Brand,10888,476,245.12,8,993.48',
);

describe('weighted account figures', () => {
  it('computes account CTR from account totals, not from a mean of campaign percentages', () => {
    const account = accountStats(parseReport(REGRESSION));
    expect(account.impressions).toBe(17888);
    expect(account.clicks).toBe(576);
    expect(account.ctr).toBeCloseTo((576 / 17888) * 100, 6);
    expect((account.ctr as number).toFixed(2)).toBe('3.22');

    const perCampaign = campaignStats(parseReport(REGRESSION));
    const unweightedMean =
      perCampaign.reduce((total, campaign) => total + (campaign.ctr ?? 0), 0) / perCampaign.length;
    expect(unweightedMean.toFixed(2)).toBe('2.90');
    expect((account.ctr as number).toFixed(2)).not.toBe(unweightedMean.toFixed(2));
  });

  it('derives cost per click, conversion rate, cost per conversion and ROAS from totals', () => {
    const account = accountStats(parseReport(REGRESSION));
    expect(account.cpc).toBeCloseTo(645.12 / 576, 6);
    expect(account.conversionRate).toBeCloseTo((8 / 576) * 100, 6);
    expect(account.cpa).toBeCloseTo(645.12 / 8, 6);
    expect(account.roas).toBeCloseTo(993.48 / 645.12, 6);
  });

  it('takes its arithmetic from the shared metrics layer, including cost per mille', () => {
    // The private copies of sum/percent/ratio that used to live in this file
    // had no cpm at all, which is how two layers ended up disagreeing.
    const account = accountStats(parseReport(REGRESSION));
    expect(account.cpm).toBeCloseTo((645.12 / 17888) * 1000, 6);
    expect(account.rows).toBe(2);
  });
});

describe('regression fixture', () => {
  const findings = detect(REGRESSION);

  it('fires SPEND_NO_CONVERSIONS, SPEND_CONCENTRATION and LOW_CTR_VS_ACCOUNT on Generic', () => {
    for (const code of ['SPEND_NO_CONVERSIONS', 'SPEND_CONCENTRATION', 'LOW_CTR_VS_ACCOUNT']) {
      const hit = findings.find((finding) => finding.code === code);
      expect(hit, `expected ${code}`).toBeDefined();
      expect(hit?.affectedCampaigns).toEqual(['Generic']);
    }
  });

  it('quotes the weighted rest-of-account CTR of 4.37%, never the 2.90% unweighted mean', () => {
    const ctr = findings.find((finding) => finding.code === 'LOW_CTR_VS_ACCOUNT');
    expect(ctr?.explanation).toContain('1.43%');
    expect(ctr?.explanation).toContain('4.37%');
    expect(ctr?.explanation).not.toContain('2.90');
    expect(evidenceValue(ctr, 'Rest of account CTR (weighted)')).toBe('4.37%');
  });

  it('describes the CTR rule as an internal account comparison, not a benchmark', () => {
    const ctr = findings.find((finding) => finding.code === 'LOW_CTR_VS_ACCOUNT');
    expect(ctr?.title).toMatch(/compared with the rest of this account/i);
    expect(ctr?.explanation).toMatch(/internal account comparison/i);
    expect(ctr?.explanation).toMatch(/not an industry benchmark/i);
    expect(ctr?.evidence.map((item) => item.value)).toContain(
      'internal account comparison, not an industry benchmark',
    );
  });

  it('produces no high-severity finding against Brand', () => {
    const brandHighs = findings.filter(
      (finding) => finding.severity === 'high' && finding.affectedCampaigns.includes('Brand'),
    );
    expect(brandHighs).toEqual([]);
  });

  it('reports the spend share from the real account total', () => {
    const concentration = findings.find((finding) => finding.code === 'SPEND_CONCENTRATION');
    expect(evidenceValue(concentration, 'Share of spend')).toBe(((400 / 645.12) * 100).toFixed(2) + '%');
  });

  it('sorts findings with the highest severity first', () => {
    const order = { high: 0, medium: 1, low: 2, info: 3 } as const;
    const ranks = findings.map((finding) => order[finding.severity]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });
});

describe('contract shape', () => {
  it('returns well-formed findings with honest, non-empty limitations', () => {
    const findings = detect(REGRESSION);
    expect(findings.length).toBeGreaterThan(0);
    for (const finding of findings) {
      expect(DETECTION_CODES).toContain(finding.code as DetectionCode);
      expect(SEVERITIES).toContain(finding.severity);
      expect(finding.title.length).toBeGreaterThan(0);
      expect(finding.explanation.length).toBeGreaterThan(0);
      expect(Array.isArray(finding.affectedCampaigns)).toBe(true);
      expect(finding.evidence.length).toBeGreaterThan(0);
      expect(finding.relatedRecommendations.length).toBeGreaterThan(0);
      for (const rec of finding.relatedRecommendations) expect(rec).toMatch(/^REC_[A-Z_]+$/);
      expect(finding.limitations.length).toBeGreaterThan(0);
      for (const limitation of finding.limitations) expect(limitation.length).toBeGreaterThan(0);
    }
  });

  it('exposes one runnable rule per code', () => {
    expect(DETECTION_RULES.map((rule) => rule.code).sort()).toEqual([...DETECTION_CODES].sort());
  });

  it('throws on a code no rule implements rather than returning nothing', () => {
    expect(() => runRule('NOT_A_RULE' as DetectionCode, parseReport(REGRESSION), context())).toThrow(
      /Unknown detection rule: NOT_A_RULE/,
    );
  });
});

/* ================================================================ *
 * Published maps — the ones nothing used to check
 * ================================================================ */

describe('published rule maps', () => {
  it('names a metric from the shared vocabulary, or null, for every code', () => {
    expect(Object.keys(DETECTION_RULE_METRICS).sort()).toEqual([...DETECTION_CODES].sort());
    for (const [code, metric] of Object.entries(DETECTION_RULE_METRICS)) {
      if (metric === null) continue;
      expect(METRICS, `${code} names an unknown metric`).toContain(metric);
    }
  });

  it('points every detection code at a recommendation the library actually publishes', () => {
    // The drift this catches is silent at runtime: a finding would simply
    // arrive with a relatedRecommendations entry nothing can render.
    for (const code of DETECTION_CODES) {
      const recommendationCodes = DETECTION_RECOMMENDATION_CODES[code];
      expect(recommendationCodes.length, `${code} has no recommendation`).toBeGreaterThan(0);
      const definition = RECOMMENDATION_LIBRARY[code];
      expect(definition, `recommendations.ts has no entry for ${code}`).toBeDefined();
      expect(recommendationCodes).toContain(definition!.code);
      expect(FINDING_TO_RECOMMENDATION[code]).toBe(definition!.code);
    }
  });

  it('publishes a recommendation for every finding code and no code the detector cannot emit', () => {
    expect(Object.keys(RECOMMENDATION_LIBRARY).sort()).toEqual([...DETECTION_CODES].sort());
  });
});

/* ================================================================ *
 * Platform parity — the test that keeps Google words out of Meta
 * ================================================================ */

type ColumnName = 'campaign' | 'impressions' | 'clicks' | 'cost' | 'conversions' | 'value';

/** Each platform's own header spellings, so the parser mapping is exercised too. */
const PLATFORM_HEADERS: Record<Platform, Record<ColumnName, string>> = {
  google_ads: {
    campaign: 'Campaign',
    impressions: 'Impressions',
    clicks: 'Clicks',
    cost: 'Cost',
    conversions: 'Conversions',
    value: 'Conversion value',
  },
  meta_ads: {
    campaign: 'Campaign name',
    impressions: 'Impressions',
    clicks: 'Link clicks',
    cost: 'Amount spent',
    conversions: 'Results',
    value: 'Purchases conversion value',
  },
};

const ALL_COLUMNS: ColumnName[] = ['campaign', 'impressions', 'clicks', 'cost', 'conversions', 'value'];

function platformCsv(platform: Platform, columns: ColumnName[], rows: (string | number)[][]): string {
  const header = columns.map((column) => PLATFORM_HEADERS[platform][column]).join(',');
  return csv(header, ...rows.map((row) => row.join(',')));
}

/**
 * Between them these six files fire all fourteen rules, on either platform.
 * Campaign names are deliberately neutral: a campaign called "Brand Keywords"
 * would trip the blocklist on its own and prove nothing.
 */
const PARITY_FIXTURES: { label: string; columns: ColumnName[]; rows: (string | number)[][] }[] = [
  {
    label: 'wasteful dominant campaign',
    columns: ALL_COLUMNS,
    rows: [
      ['Weak', 60000, 300, 3000, 0, 0],
      ['Steady', 60000, 3000, 600, 60, 6000],
    ],
  },
  {
    label: 'expensive conversions',
    columns: ALL_COLUMNS,
    rows: [
      ['Cheap', 60000, 3000, 1000, 90, 9000],
      ['Pricey', 60000, 3000, 3000, 10, 1000],
    ],
  },
  {
    label: 'broken delivery',
    columns: ALL_COLUMNS,
    rows: [
      ['Silent', 60000, 0, 500, 0, 0],
      ['Ghost', 0, 40, 80, 0, 0],
      ['Paused', 0, 0, 0, 0, 0],
      ['Healthy', 60000, 3000, 600, 60, 6000],
    ],
  },
  {
    label: 'no conversion column',
    columns: ['campaign', 'impressions', 'clicks', 'cost'],
    rows: [
      ['One', 60000, 3000, 600],
      ['Two', 60000, 3000, 600],
    ],
  },
  {
    label: 'no value column',
    columns: ['campaign', 'impressions', 'clicks', 'cost', 'conversions'],
    rows: [
      ['One', 60000, 3000, 600, 60],
      ['Two', 60000, 3000, 600, 60],
    ],
  },
  {
    label: 'dirty export',
    columns: ALL_COLUMNS,
    rows: [
      ['Alpha', 60000, 3000, 600, 60, 6000],
      ['Alpha', 60000, 3000, 600, 60, 6000],
      ['Beta', 'abc', 100, 50, 1, 10],
      ['Gamma', -100, 5, -20, 0, 0],
    ],
  },
];

/** Vocabulary that is only ever correct on one platform. */
const GOOGLE_ONLY: RegExp[] = [
  /\bkeywords?\b/i,
  /\bsearch terms?\b/i,
  /\bquality score\b/i,
  /\bad groups?\b/i,
  /\bperformance max\b/i,
  /\bad relevance\b/i,
  /\bdisplay and video\b/i,
  /\bconversions column\b/i,
  /\bcost per conversion\b/i,
];

const META_ONLY: RegExp[] = [
  /\bad sets?\b/i,
  /\blink clicks?\b/i,
  /\baudience network\b/i,
  /\breels\b/i,
  /\bpixel\b/i,
  /\bconversions api\b/i,
  /\bresults column\b/i,
  /\bcost per result\b/i,
  /\blearning phase\b/i,
  /\bquality ranking\b/i,
  /\bengagement rate ranking\b/i,
  /\bpurchase conversion value\b/i,
];

const FORBIDDEN_TERMS: Record<Platform, RegExp[]> = {
  google_ads: META_ONLY,
  meta_ads: GOOGLE_ONLY,
};

function findingText(finding: Finding): { where: string; text: string }[] {
  return [
    { where: 'title', text: finding.title },
    { where: 'explanation', text: finding.explanation },
    ...finding.evidence.map((item, index) => ({ where: `evidence[${index}].label`, text: item.label })),
    ...finding.evidence.map((item, index) => ({ where: `evidence[${index}].value`, text: item.value })),
    ...finding.limitations.map((text, index) => ({ where: `limitations[${index}]`, text })),
    // comparisonBasis is machine-facing but renderable, so it is held to the
    // same vocabulary rules as everything else a user could end up reading.
    ...(finding.comparisonBasis === null || finding.comparisonBasis === undefined
      ? []
      : [{ where: 'comparisonBasis', text: finding.comparisonBasis }]),
    // A supporting signal is rendered beside the finding that absorbed it, so
    // it is held to the same vocabulary rules. Grouping must not be a way for
    // Google wording to re-enter a Meta report through a side door.
    ...(finding.supportingSignals ?? []).flatMap((signal, index) => [
      { where: `supportingSignals[${index}].summary`, text: signal.summary },
      ...(signal.comparisonBasis === null
        ? []
        : [{ where: `supportingSignals[${index}].comparisonBasis`, text: signal.comparisonBasis }]),
      ...signal.evidence.flatMap((item, position) => [
        { where: `supportingSignals[${index}].evidence[${position}].label`, text: item.label },
        { where: `supportingSignals[${index}].evidence[${position}].value`, text: item.value },
      ]),
    ]),
    // The confidence reasons are printed under the finding they explain.
    ...(finding.confidenceBasis === undefined
      ? []
      : [
          { where: 'confidenceBasis.evidenceReason', text: finding.confidenceBasis.evidenceReason },
          { where: 'confidenceBasis.benchmarkReason', text: finding.confidenceBasis.benchmarkReason },
          { where: 'confidenceBasis.causalReason', text: finding.confidenceBasis.causalReason },
        ]),
  ];
}

describe.each(PLATFORMS)('platform vocabulary — %s', (platform) => {
  const forbidden = FORBIDDEN_TERMS[platform];

  it.each(PARITY_FIXTURES.map((fixture) => [fixture.label, fixture] as const))(
    'uses no other platform\'s vocabulary on the %s fixture',
    (_label, fixture) => {
      const findings = detect(platformCsv(platform, fixture.columns, fixture.rows), { platform });
      expect(findings.length).toBeGreaterThan(0);
      for (const finding of findings) {
        for (const { where, text } of findingText(finding)) {
          for (const term of forbidden) {
            expect(
              term.test(text),
              `${finding.code}.${where} on ${platform} contains ${term}: "${text}"`,
            ).toBe(false);
          }
        }
      }
    },
  );

  /**
   * Positive control. Without this the blocklist above could pass because the
   * terms never occur anywhere, rather than because they occur only where they
   * belong.
   */
  it('does use its own platform\'s vocabulary, so the blocklist is testing something', () => {
    const own = FORBIDDEN_TERMS[platform === 'google_ads' ? 'meta_ads' : 'google_ads'];
    const text = PARITY_FIXTURES.flatMap((fixture) =>
      detect(platformCsv(platform, fixture.columns, fixture.rows), { platform }).flatMap((finding) =>
        findingText(finding).map((part) => part.text),
      ),
    ).join(' \n ');
    const used = own.filter((term) => term.test(text));
    expect(used.length, `no ${platform} vocabulary appeared at all`).toBeGreaterThanOrEqual(4);
  });

  /**
   * The same question the recommendation builder asks, asked here.
   *
   * Detection limitations are copied verbatim into recommendations, so the
   * authoritative list of what belongs to which platform lives in one file and
   * both engines read it. The local blocklist above is kept as well: it covers
   * phrases this file owns that the shared list has no reason to know about.
   */
  it.each(PARITY_FIXTURES.map((fixture) => [fixture.label, fixture] as const))(
    'passes the recommendation engine\'s own vocabulary guard on the %s fixture',
    (_label, fixture) => {
      const findings = detect(platformCsv(platform, fixture.columns, fixture.rows), { platform });
      expect(findings.length).toBeGreaterThan(0);
      for (const finding of findings) {
        for (const { where, text } of findingText(finding)) {
          const foreign = foreignPlatformTerm(platform, text) ?? foreignMetricName(platform, text);
          expect(foreign, `${finding.code}.${where} on ${platform}: "${text}"`).toBeNull();
        }
      }
    },
  );

  it('fires every rule at least once across the fixtures', () => {
    const seen = new Set<string>();
    for (const fixture of PARITY_FIXTURES) {
      const text = platformCsv(platform, fixture.columns, fixture.rows);
      // Suppression hides some rules in a full run, so the per-rule check is
      // what proves each one can speak on this platform at all.
      for (const code of DETECTION_CODES) {
        if (fire(code, text, { platform }).length > 0) seen.add(code);
      }
    }
    expect([...seen].sort()).toEqual([...DETECTION_CODES].sort());
  });

  it('calls the conversions column what this platform calls it', () => {
    const vocabulary = PLATFORM_VOCABULARY[platform];
    const noConversions = platformCsv(platform, ['campaign', 'impressions', 'clicks', 'cost'], [
      ['One', 60000, 3000, 600],
    ]);
    const finding = fire('MISSING_CONVERSION_TRACKING', noConversions, { platform })[0];
    expect(finding.title).toContain(vocabulary.conversionsColumn);
    expect(finding.evidence[0].label).toBe(vocabulary.conversionsLabel);
  });
});

describe('platform thresholds', () => {
  it('shares every multiplier and raises only the Meta impression floors', () => {
    const google = buildDetectionInput(parseReport(REGRESSION), context({ platform: 'google_ads' }));
    const meta = buildDetectionInput(parseReport(REGRESSION), context({ platform: 'meta_ads' }));

    expect(google.thresholds.lowCtrMultiplier).toBe(meta.thresholds.lowCtrMultiplier);
    expect(google.thresholds.highCpaMultiplier).toBe(meta.thresholds.highCpaMultiplier);
    expect(google.thresholds.highCpcMultiplier).toBe(meta.thresholds.highCpcMultiplier);
    expect(google.thresholds.spendConcentrationShare).toBe(meta.thresholds.spendConcentrationShare);

    expect(meta.thresholds.lowCtrMinImpressions).toBeGreaterThan(google.thresholds.lowCtrMinImpressions);
    expect(meta.thresholds.impressionsNoClicksMinImpressions).toBeGreaterThan(
      google.thresholds.impressionsNoClicksMinImpressions,
    );
  });

  it('lets an explicit threshold override beat the platform default', () => {
    const input = buildDetectionInput(
      parseReport(REGRESSION),
      context({ platform: 'meta_ads', thresholds: { lowCtrMinImpressions: 10 } }),
    );
    expect(input.thresholds.lowCtrMinImpressions).toBe(10);
  });
});

/* ================================================================ *
 * Self-exclusion
 * ================================================================ */

describe('comparison against the rest of the account', () => {
  /**
   * The case the old code could not flag: a campaign large enough to drag the
   * account average down to its own level, then compared against that average.
   */
  const DOMINATED = csv(
    'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
    'Giant,1000000,5000,10000,100,10000',
    'SmallA,10000,500,100,10,1000',
    'SmallB,10000,500,100,10,1000',
  );

  it('flags the biggest campaign that the whole-account average would have hidden', () => {
    const report = parseReport(DOMINATED);
    const account = accountStats(report);
    // Including itself, Giant is above half the account CTR and survives.
    expect((account.ctr as number) * DETECTION_THRESHOLDS.lowCtrMultiplier).toBeLessThan(0.5);

    const findings = fire('LOW_CTR_VS_ACCOUNT', DOMINATED);
    expect(findings.map((finding) => finding.affectedCampaigns[0])).toEqual(['Giant']);
    // The rest of the account runs at 1,000 / 20,000 = 5.00%.
    expect(evidenceValue(findings[0], 'Rest of account CTR (weighted)')).toBe('5.00%');
  });

  it('weights the rest of the account by totals, not by a mean of the other campaigns', () => {
    const weighted = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Target,20000,100,100,0,0',
      'Big,100000,5000,500,50,5000',
      'Small,1000,100,50,5,500',
    );
    // Weighted rest: 5,100 / 101,000 = 5.05%. Mean of the other two: 7.50%.
    const findings = fire('LOW_CTR_VS_ACCOUNT', weighted);
    expect(findings[0].explanation).toContain('5.05%');
    expect(findings[0].explanation).not.toContain('7.50');
  });

  it('says nothing about the rest of an account that has no rest', () => {
    const single = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Only,10000,10,500,1');
    for (const code of [
      'LOW_CTR_VS_ACCOUNT',
      'HIGH_CPA_VS_ACCOUNT',
      'HIGH_CPC_VS_ACCOUNT',
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
    ] as DetectionCode[]) {
      expect(fire(code, single), code).toEqual([]);
    }
  });

  it('exposes the rest of the account as a usable summary', () => {
    const input = buildDetectionInput(parseReport(REGRESSION), context());
    const rest = input.restOfAccount('Generic');
    expect(rest?.clicks).toBe(476);
    expect(rest?.impressions).toBe(10888);
    expect(rest?.rows).toBe(1);
    expect(input.restOfAccount('Nope')).toBeNull();
  });
});

/* ================================================================ *
 * Rule by rule
 * ================================================================ */

describe('SPEND_NO_CONVERSIONS', () => {
  it('fires when a campaign spent money and recorded zero conversions', () => {
    const findings = fire('SPEND_NO_CONVERSIONS', REGRESSION);
    expect(codes(findings)).toEqual(['SPEND_NO_CONVERSIONS']);
    expect(findings[0].severity).toBe('high');
    expect(findings[0].explanation).toContain('400.00');
  });

  it('does not fire when there is no conversions column — that is missing data, not failure', () => {
    const noConversions = csv('Campaign,Impressions,Clicks,Cost', 'Generic,7000,100,400', 'Brand,10888,476,245');
    expect(fire('SPEND_NO_CONVERSIONS', noConversions)).toEqual([]);
    expect(codes(detect(noConversions))).toContain('MISSING_CONVERSION_TRACKING');
  });

  it('does not fire on a campaign that spent nothing', () => {
    const noSpend = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Idle,500,2,0,0', 'Brand,10000,400,200,10');
    expect(fire('SPEND_NO_CONVERSIONS', noSpend)).toEqual([]);
  });

  it('treats an unreadable conversions cell as unknown, not as zero', () => {
    const blank = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Unknown,10000,400,500,',
      'Brand,10000,400,200,10',
    );
    expect(fire('SPEND_NO_CONVERSIONS', blank)).toEqual([]);
  });

  /**
   * The defect: $1.20 of spend with no conversions used to open the report as
   * a high-severity finding.
   */
  it('stays quiet below one rest-of-account conversion worth of spend', () => {
    const trivial = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Trivial,1000,20,1.20,0',
      'Main,60000,3000,600,60',
    );
    // The rest of the account buys a conversion for 10.00, so 1.20 has not yet
    // bought a chance at one.
    expect(fire('SPEND_NO_CONVERSIONS', trivial)).toEqual([]);
  });

  it('files medium when the spend bought one chance and high when it bought three', () => {
    const one = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Quiet,1000,20,15,0',
      'Main,60000,3000,600,60',
    );
    const many = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Quiet,1000,20,40,0',
      'Main,60000,3000,600,60',
    );
    expect(fire('SPEND_NO_CONVERSIONS', one)[0].severity).toBe('medium');
    expect(fire('SPEND_NO_CONVERSIONS', many)[0].severity).toBe('high');
  });

  it('falls back to share of spend when the whole account recorded nothing', () => {
    const dead = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'A,10000,400,500,0',
      'B,10000,400,500,0',
    );
    const findings = fire('SPEND_NO_CONVERSIONS', dead);
    expect(findings).toHaveLength(2);
    expect(findings[0].severity).toBe('high');
    expect(findings[0].explanation).toMatch(/no internal rate/i);
  });
});

describe('SPEND_CONCENTRATION', () => {
  it('fires when one campaign takes at least half the account spend', () => {
    const findings = fire('SPEND_CONCENTRATION', REGRESSION);
    expect(findings[0].affectedCampaigns).toEqual(['Generic']);
    expect(findings[0].severity).toBe('medium');
  });

  it('never fires on a single-campaign account', () => {
    const single = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Only,1000,50,500,5');
    expect(fire('SPEND_CONCENTRATION', single)).toEqual([]);
  });

  it('does not fire when spend is spread evenly', () => {
    const even = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'A,1000,50,100,5',
      'B,1000,50,100,5',
      'C,1000,50,100,5',
    );
    expect(fire('SPEND_CONCENTRATION', even)).toEqual([]);
  });

  /** A tie is a split, not a concentration. Both campaigns used to be flagged. */
  it('flags neither campaign in a 50/50 two-campaign account', () => {
    const halves = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'A,10000,500,500,1',
      'B,10000,500,500,1',
    );
    expect(fire('SPEND_CONCENTRATION', halves)).toEqual([]);
  });

  it('flags only the single largest spender, not every campaign over the line', () => {
    const uneven = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Lead,10000,500,350,1',
      'Second,10000,500,330,9',
      'Third,10000,500,320,9',
    );
    const findings = fire('SPEND_CONCENTRATION', uneven, { thresholds: { spendConcentrationShare: 0.3 } });
    expect(findings).toHaveLength(1);
    expect(findings[0].affectedCampaigns).toEqual(['Lead']);
  });

  it('respects a tuned threshold', () => {
    const uneven = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Lead,10000,500,350,1',
      'Second,10000,500,330,9',
      'Third,10000,500,320,9',
    );
    expect(fire('SPEND_CONCENTRATION', uneven)).toEqual([]);
    expect(fire('SPEND_CONCENTRATION', uneven, { thresholds: { spendConcentrationShare: 0.3 } })).toHaveLength(1);
  });

  /** "Do not automatically classify concentrated spend as bad performance." */
  it('does not flag a dominant campaign that out-earns the rest of the account', () => {
    const profitable = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Hero,100000,5000,8000,800,40000',
      'Small,10000,500,1000,20,600',
    );
    expect(fire('SPEND_CONCENTRATION', profitable)).toEqual([]);
  });

  it('flags the same dominant campaign once it under-earns the rest of the account', () => {
    const unprofitable = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Hero,100000,5000,8000,800,800',
      'Small,10000,500,1000,20,600',
    );
    const findings = fire('SPEND_CONCENTRATION', unprofitable);
    expect(findings[0].affectedCampaigns).toEqual(['Hero']);
    expect(evidenceValue(findings[0], 'Campaign return on ad spend')).toBe('0.10x');
  });

  it('falls back to cost per conversion when no conversion value was exported', () => {
    const profitable = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Hero,100000,5000,8000,800',
      'Small,10000,500,1000,20',
    );
    // Hero buys a conversion for 10.00, the rest for 50.00.
    expect(fire('SPEND_CONCENTRATION', profitable)).toEqual([]);
  });

  it('says plainly that it cannot judge the spend when no conversion data exists', () => {
    const noConversions = csv('Campaign,Impressions,Clicks,Cost', 'Lead,10000,500,900', 'Small,10000,500,100');
    const findings = fire('SPEND_CONCENTRATION', noConversions);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('medium');
    expect(findings[0].limitations.join(' ')).toMatch(/no conversion data/i);
    expect(evidenceValue(findings[0], 'Performance check')).toMatch(/no conversion data/i);
  });

  /** One number, one value. The title used to round to 0 d.p. and the evidence to 2. */
  it('prints the same share in the title and in the evidence', () => {
    const report = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Lead,60000,300,615,0,0',
      'Other,60000,3000,385,40,4000',
    );
    const found = fire('SPEND_CONCENTRATION', report)[0];
    expect(found.title).toContain('61.50%');
    expect(found.title).not.toMatch(/\b62%/);
    expect(evidenceValue(found, 'Share of spend')).toBe('61.50%');
    expect(found.explanation).toContain('61.50%');
  });

  /** A credit row deflates the denominator; the title used to read "200%". */
  it('never reports a share above 100% or below zero when a cost is negative', () => {
    const credited = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Big,10000,500,1000,10,2000',
      'Credit,1000,50,-800,0,0',
    );
    expect(fire('SPEND_CONCENTRATION', credited)).toEqual([]);

    const everything = detect(credited);
    expect(codes(everything)).toContain('NEGATIVE_VALUES');
    for (const finding of everything) {
      for (const item of finding.evidence) {
        if (!/share/i.test(item.label)) continue;
        const parsed = Number.parseFloat(item.value);
        expect(parsed).toBeGreaterThanOrEqual(0);
        expect(parsed).toBeLessThanOrEqual(100);
      }
    }
  });
});

describe('LOW_CTR_VS_ACCOUNT', () => {
  it('does NOT fire when every campaign has an equally poor CTR', () => {
    // The documented limit of an internal comparison: a uniformly weak account
    // has no outlier to flag. Only an industry benchmark could catch this.
    const uniformlyPoor = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'A,10000,50,100,1',
      'B,10000,50,100,1',
      'C,10000,50,100,1',
    );
    const account = accountStats(parseReport(uniformlyPoor));
    expect(account.ctr).toBeCloseTo(0.5, 6);
    expect(fire('LOW_CTR_VS_ACCOUNT', uniformlyPoor)).toEqual([]);
    const ctrLimitations = detect(REGRESSION).find((f) => f.code === 'LOW_CTR_VS_ACCOUNT')?.limitations ?? [];
    expect(ctrLimitations.some((limitation) => /uniformly weak|every campaign/i.test(limitation))).toBe(true);
  });

  it('ignores campaigns below the minimum impression floor', () => {
    const thin = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Big,10000,500,100,5', 'Tiny,50,0,10,0');
    expect(fire('LOW_CTR_VS_ACCOUNT', thin)).toEqual([]);
    const tuned = fire('LOW_CTR_VS_ACCOUNT', thin, { thresholds: { lowCtrMinImpressions: 10 } });
    expect(tuned[0].affectedCampaigns).toEqual(['Tiny']);
  });

  it('states it cannot see keywords, ads or Quality Score on Google', () => {
    const findings = fire('LOW_CTR_VS_ACCOUNT', REGRESSION);
    expect(findings[0].limitations.join(' ')).toMatch(/Quality Score/);
  });

  it('states it cannot see creative, placements or audiences on Meta', () => {
    const metaReport = platformCsv('meta_ads', ALL_COLUMNS, [
      ['Weak', 60000, 300, 3000, 0, 0],
      ['Steady', 60000, 3000, 600, 60, 6000],
    ]);
    const findings = fire('LOW_CTR_VS_ACCOUNT', metaReport, { platform: 'meta_ads' });
    expect(findings[0].limitations.join(' ')).toMatch(/creative, placements or audiences/i);
    expect(findings[0].limitations.join(' ')).not.toMatch(/Quality Score/);
  });
});

describe('HIGH_CPA_VS_ACCOUNT', () => {
  const expensive = csv(
    'Campaign,Impressions,Clicks,Cost,Conversions',
    'Cheap,10000,500,100,9',
    'Pricey,10000,500,300,1',
  );

  it('fires above twice the weighted rest-of-account cost per conversion', () => {
    const findings = fire('HIGH_CPA_VS_ACCOUNT', expensive);
    expect(findings[0].affectedCampaigns).toEqual(['Pricey']);
    expect(findings[0].explanation).toContain('300.00');
    expect(findings[0].severity).toBe('medium');
    // The rest of the account buys a conversion for 100 / 9 = 11.11.
    expect(evidenceValue(findings[0], 'Rest of account cost per conversion (weighted)')).toBe('11.11');
  });

  it('stays quiet when the rest of the account has too few conversions to compare', () => {
    // The rest of the account carries 1.5 conversions, which is too thin a base
    // to call, so the rule holds its tongue until the minimum is lowered.
    const thin = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Cheap,10000,500,15,1.5',
      'Pricey,10000,500,100,0.5',
    );
    expect(fire('HIGH_CPA_VS_ACCOUNT', thin)).toEqual([]);
    const tuned = fire('HIGH_CPA_VS_ACCOUNT', thin, { thresholds: { highCpaMinAccountConversions: 1 } });
    expect(tuned).toHaveLength(1);
    expect(tuned[0].affectedCampaigns).toEqual(['Pricey']);
  });

  /** Three clicks and one conversion is not a cost per conversion. */
  it('ignores a campaign below the minimum click floor however expensive it looks', () => {
    const tiny = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Tiny,60,3,60,1',
      'Main,60000,3000,600,60',
    );
    expect(fire('HIGH_CPA_VS_ACCOUNT', tiny)).toEqual([]);
    const tuned = fire('HIGH_CPA_VS_ACCOUNT', tiny, { thresholds: { highCpaMinCampaignClicks: 3 } });
    expect(tuned[0].affectedCampaigns).toEqual(['Tiny']);
  });

  it('does not fire without a conversions column', () => {
    const noConversions = csv('Campaign,Impressions,Clicks,Cost', 'Cheap,10000,500,100', 'Pricey,10000,500,300');
    expect(fire('HIGH_CPA_VS_ACCOUNT', noConversions)).toEqual([]);
  });
});

describe('HIGH_CPC_VS_ACCOUNT', () => {
  const withConversions = csv(
    'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
    'Normal,10000,900,900,90,2700',
    'Expensive,10000,100,1000,10,100',
  );

  it('fires above twice the weighted rest-of-account cost per click', () => {
    const findings = fire('HIGH_CPC_VS_ACCOUNT', withConversions);
    expect(findings[0].affectedCampaigns).toEqual(['Expensive']);
    expect(findings[0].severity).toBe('low');
  });

  it('ignores campaigns below the minimum click floor', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost', 'Normal,10000,900,900', 'Expensive,1000,10,100');
    expect(fire('HIGH_CPC_VS_ACCOUNT', report)).toEqual([]);
    expect(fire('HIGH_CPC_VS_ACCOUNT', report, { thresholds: { highCpcMinClicks: 5 } })).toHaveLength(1);
  });

  it('labels money with the currency from the audit context when one is known', () => {
    const findings = fire('HIGH_CPC_VS_ACCOUNT', withConversions, { currency: 'PKR' });
    expect(findings[0].evidence[0].label).toBe('Campaign cost per click');
    expect(findings[0].evidence[0].value).toBe('PKR 10.00');
  });

  /** "Do not flag a campaign simply because its CPC is higher if it converts well." */
  it('does not flag an expensive click that returns more than the rest of the account', () => {
    const profitable = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Normal,100000,9000,900,90,900',
      'Premium,10000,1000,1000,200,5000',
    );
    expect(fire('HIGH_CPC_VS_ACCOUNT', profitable)).toEqual([]);
  });

  it('uses cost per conversion as the guard when no conversion value was exported', () => {
    const profitable = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Normal,100000,9000,900,90',
      'Premium,10000,1000,1000,200',
    );
    // Premium buys a conversion for 5.00, the rest for 10.00.
    expect(fire('HIGH_CPC_VS_ACCOUNT', profitable)).toEqual([]);
  });

  /**
   * Missing conversion data cannot establish that a campaign is fine, so the
   * outlier is still reported — but at `info`, because "this click costs more"
   * is all the file supports.
   */
  it('downgrades to info when the file carries no conversion data either way', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost', 'Normal,10000,900,900', 'Expensive,10000,100,1000');
    const findings = fire('HIGH_CPC_VS_ACCOUNT', report);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('info');
    expect(findings[0].explanation).toMatch(/no conversion data/i);
    expect(findings[0].explanation).toMatch(/not as waste/i);
  });

  it('is the rule that puts the contract\'s info severity to use', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost', 'Normal,10000,900,900', 'Expensive,10000,100,1000');
    expect(detect(report).some((finding) => finding.severity === 'info')).toBe(true);
  });
});

describe('LOW_CONVERSION_RATE_VS_ACCOUNT', () => {
  it('fires below half the weighted rest-of-account conversion rate', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Good,10000,500,250,50', 'Poor,10000,500,250,1');
    const findings = fire('LOW_CONVERSION_RATE_VS_ACCOUNT', report);
    expect(findings[0].affectedCampaigns).toEqual(['Poor']);
    expect(findings[0].explanation).toContain('0.20%');
    expect(evidenceValue(findings[0], 'Rest of account conversion rate (weighted)')).toBe('10.00%');
    expect(findings[0].evidence.map((item) => item.label)).toContain('Campaign conversion rate');
  });

  it('ignores campaigns below the minimum click floor', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Good,10000,500,250,50', 'Poor,1000,10,10,0');
    expect(fire('LOW_CONVERSION_RATE_VS_ACCOUNT', report)).toEqual([]);
  });

  it('does not fire without a conversions column', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost', 'Good,10000,500,250', 'Poor,10000,500,250');
    expect(fire('LOW_CONVERSION_RATE_VS_ACCOUNT', report)).toEqual([]);
  });
});

describe('CLICKS_NO_IMPRESSIONS', () => {
  it('flags clicks recorded against zero impressions as a data integrity problem', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Broken,0,25,50,0', 'Brand,10000,400,200,10');
    const findings = fire('CLICKS_NO_IMPRESSIONS', report);
    expect(findings[0].affectedCampaigns).toEqual(['Broken']);
    expect(findings[0].severity).toBe('high');
    expect(findings[0].explanation).toMatch(/cannot happen without an impression/i);
  });

  it('does not fire when impressions are simply absent from the export', () => {
    const report = csv('Campaign,Clicks,Cost,Conversions', 'Brand,25,50,0');
    expect(fire('CLICKS_NO_IMPRESSIONS', report)).toEqual([]);
  });
});

describe('IMPRESSIONS_NO_CLICKS', () => {
  const silent = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Silent,1500,0,40,0', 'Brand,10000,400,200,10');

  it('fires at a thousand impressions with no clicks', () => {
    const findings = fire('IMPRESSIONS_NO_CLICKS', silent);
    expect(findings[0].affectedCampaigns).toEqual(['Silent']);
    expect(findings[0].severity).toBe('medium');
  });

  it('stays quiet just below the impression floor', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Silent,999,0,40,0', 'Brand,10000,400,200,10');
    expect(fire('IMPRESSIONS_NO_CLICKS', report)).toEqual([]);
    expect(
      fire('IMPRESSIONS_NO_CLICKS', report, { thresholds: { impressionsNoClicksMinImpressions: 500 } }),
    ).toHaveLength(1);
  });

  /** The removed sentence was "at this impression volume that is unlikely to be chance". */
  it('makes no claim of chance without a rate to measure it against', () => {
    const single = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Only,5000,0,40,0');
    const findings = fire('IMPRESSIONS_NO_CLICKS', single);
    expect(findings).toHaveLength(1);
    expect(findings[0].explanation).not.toMatch(/unlikely|chance|rarer/i);
    expect(findings[0].evidence.map((item) => item.label)).not.toContain('Rest of account CTR (weighted)');
  });

  it('quotes the rest of the account and names the model when it does claim improbability', () => {
    const findings = fire('IMPRESSIONS_NO_CLICKS', silent);
    expect(findings[0].explanation).toMatch(/rarer than 1 in 1,000/);
    expect(findings[0].explanation).toMatch(/independent chance to click/i);
    expect(findings[0].limitations.join(' ')).toMatch(/not a significance test/i);
    expect(evidenceValue(findings[0], 'Rest of account CTR (weighted)')).toBe('4.00%');
  });

  it('computes the zero-click probability it quotes', () => {
    expect(zeroClickProbability(1500, 4)).toBeCloseTo(Math.exp(1500 * Math.log(0.96)), 12);
    expect(zeroClickProbability(0, 4)).toBeNull();
    expect(zeroClickProbability(1000, 0)).toBeNull();
    expect(zeroClickProbability(1000, 100)).toBeNull();
  });
});

describe('ZERO_IMPRESSIONS', () => {
  it('flags a campaign that did not serve and did not spend', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Paused,0,0,0,0', 'Brand,10000,400,200,10');
    const findings = fire('ZERO_IMPRESSIONS', report);
    expect(findings[0].affectedCampaigns).toEqual(['Paused']);
    expect(findings[0].severity).toBe('low');
    expect(findings[0].limitations.join(' ')).toMatch(/status|paused/i);
  });

  it('does not claim a campaign is paused when it recorded clicks', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Broken,0,5,0,0');
    expect(fire('ZERO_IMPRESSIONS', report)).toEqual([]);
  });
});

describe('MISSING_CONVERSION_TRACKING', () => {
  const noConversions = csv('Campaign,Impressions,Clicks,Cost', 'Generic,7000,100,400', 'Brand,10888,476,245');

  it('fires once, at account level, when no conversions column exists', () => {
    const findings = fire('MISSING_CONVERSION_TRACKING', noConversions);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('high');
    expect(findings[0].affectedCampaigns).toEqual(['Generic', 'Brand']);
  });

  it('says performance cannot be assessed, not that it is bad', () => {
    const findings = fire('MISSING_CONVERSION_TRACKING', noConversions);
    expect(findings[0].explanation).toMatch(/cannot assess/i);
    expect(findings[0].explanation).toMatch(/not that those results are poor/i);
    expect(findings[0].explanation).not.toMatch(/\b(poor|bad|failing) performance\b/i);
  });

  it('does not fire when the column is present', () => {
    expect(fire('MISSING_CONVERSION_TRACKING', REGRESSION)).toEqual([]);
  });
});

describe('MISSING_CONVERSION_VALUE', () => {
  it('fires when conversions exist but carry no value', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Brand,10000,400,200,10');
    const findings = fire('MISSING_CONVERSION_VALUE', report);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('medium');
    expect(findings[0].explanation).toMatch(/return on ad spend/i);
    expect(findings[0].limitations.join(' ')).toMatch(/not estimated/i);
  });

  it('does not fire when the value column is present', () => {
    expect(fire('MISSING_CONVERSION_VALUE', REGRESSION)).toEqual([]);
  });

  it('does not fire when there are no conversions at all — that is the tracking finding', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost', 'Brand,10000,400,200');
    expect(fire('MISSING_CONVERSION_VALUE', report)).toEqual([]);
  });
});

describe('DUPLICATE_CAMPAIGN_ROWS', () => {
  const duplicated = csv(
    'Campaign,Impressions,Clicks,Cost,Conversions',
    'Brand,5000,200,100,5',
    'Brand,5000,200,100,5',
    'Generic,1000,10,50,0',
  );

  it('reports the repeated name and still sums the rows correctly', () => {
    const findings = fire('DUPLICATE_CAMPAIGN_ROWS', duplicated);
    expect(findings).toHaveLength(1);
    expect(findings[0].affectedCampaigns).toEqual(['Brand']);
    expect(findings[0].explanation).toMatch(/summed/i);
    const brand = campaignStats(parseReport(duplicated)).find((campaign) => campaign.name === 'Brand');
    expect(brand?.clicks).toBe(400);
    expect(brand?.cost).toBe(200);
    expect(brand?.rowCount).toBe(2);
  });

  it('does not fire when every campaign appears once', () => {
    expect(fire('DUPLICATE_CAMPAIGN_ROWS', REGRESSION)).toEqual([]);
  });
});

describe('INVALID_NUMERIC_VALUES', () => {
  it('detects cells in a present numeric column that could not be parsed', () => {
    const messy = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Brand,abc,200,100,5',
      'Generic,1000,,50,0',
      'Other,2000,20,80,1',
    );
    const findings = fire('INVALID_NUMERIC_VALUES', messy);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('medium');
    expect(findings[0].affectedCampaigns.sort()).toEqual(['Brand', 'Generic']);
    expect(findings[0].evidence.map((item) => item.label).sort()).toEqual([
      'Unreadable clicks cells',
      'Unreadable impressions cells',
    ]);
    expect(findings[0].limitations.join(' ')).toMatch(/blank .* malformed|malformed/i);
  });

  /** Cost, conversions and conversion value were never covered by a test. */
  it('detects unreadable cost, conversions and conversion value cells', () => {
    const messy = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'A,1000,50,xyz,5,100',
      'B,1000,50,100,,200',
      'C,1000,50,100,5,--',
    );
    const findings = fire('INVALID_NUMERIC_VALUES', messy);
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toContain('3 cells');
    expect(findings[0].evidence.map((item) => item.label).sort()).toEqual([
      'Unreadable conversion value cells',
      'Unreadable conversions cells',
      'Unreadable cost cells',
    ]);
    expect(findings[0].affectedCampaigns.sort()).toEqual(['A', 'B', 'C']);
  });

  it('names the columns the way this platform names them', () => {
    const messy = platformCsv('meta_ads', ALL_COLUMNS, [
      ['A', 1000, 50, 'xyz', 5, 100],
      ['B', 1000, '', 100, 5, 200],
    ]);
    const findings = fire('INVALID_NUMERIC_VALUES', messy, { platform: 'meta_ads' });
    expect(findings[0].evidence.map((item) => item.label).sort()).toEqual([
      'Unreadable amount spent cells',
      'Unreadable link clicks cells',
    ]);
  });

  it('does not treat an absent column as unreadable data', () => {
    expect(fire('INVALID_NUMERIC_VALUES', REGRESSION)).toEqual([]);
    const noCost = csv('Campaign,Impressions,Clicks', 'Brand,1000,50');
    expect(fire('INVALID_NUMERIC_VALUES', noCost)).toEqual([]);
  });
});

describe('NEGATIVE_VALUES', () => {
  it('flags negative impressions, clicks or cost as impossible', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Refund,-100,5,-20,0', 'Brand,10000,400,200,10');
    const findings = fire('NEGATIVE_VALUES', report);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('high');
    expect(findings[0].affectedCampaigns).toEqual(['Refund']);
    expect(findings[0].evidence.map((item) => item.label)).toEqual(['Refund — impressions', 'Refund — cost']);
  });

  it('lists at most ten negative cells and counts the rest', () => {
    const rows = Array.from({ length: 6 }, (_value, index) => `C${index},-1,-1,-1,0`);
    const report = csv('Campaign,Impressions,Clicks,Cost,Conversions', ...rows);
    const findings = fire('NEGATIVE_VALUES', report);
    // Six campaigns x three negative fields = 18 offences.
    expect(findings[0].evidence).toHaveLength(DETECTION_THRESHOLDS.negativeValueEvidenceLimit + 1);
    expect(findings[0].evidence[10].label).toBe('Further negative cells');
    expect(findings[0].evidence[10].value).toContain('8 more');
    expect(findings[0].explanation).toContain('18 negative values');
  });

  it('does not fire on a clean file', () => {
    expect(fire('NEGATIVE_VALUES', REGRESSION)).toEqual([]);
  });
});

/* ================================================================ *
 * Suppression
 * ================================================================ */

describe('suppression table', () => {
  const PAIR_FIXTURES: Record<string, string> = {
    'IMPRESSIONS_NO_CLICKS>LOW_CTR_VS_ACCOUNT': csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Silent,60000,0,0,0,0',
      'Main,60000,3000,600,60,6000',
    ),
    'IMPRESSIONS_NO_CLICKS>SPEND_NO_CONVERSIONS': csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Silent,60000,0,500,0,0',
      'Main,60000,3000,600,60,6000',
    ),
    'SPEND_NO_CONVERSIONS>LOW_CONVERSION_RATE_VS_ACCOUNT': csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Dud,60000,3000,500,0,0',
      'Main,60000,3000,600,60,6000',
    ),
    'NEGATIVE_VALUES>SPEND_CONCENTRATION': csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Lead,60000,300,3000,0,0',
      'Other,60000,3000,600,60,6000',
      'Credit,100,5,-50,0,0',
    ),
  };

  it('covers every declared pair with a fixture', () => {
    expect(DETECTION_SUPPRESSIONS.map((rule) => `${rule.cause}>${rule.symptom}`).sort()).toEqual(
      Object.keys(PAIR_FIXTURES).sort(),
    );
    for (const rule of DETECTION_SUPPRESSIONS) {
      expect(rule.reason.length, `${rule.cause}>${rule.symptom} has no reason`).toBeGreaterThan(20);
    }
  });

  it.each(DETECTION_SUPPRESSIONS.map((rule) => [`${rule.cause} suppresses ${rule.symptom}`, rule] as const))(
    '%s',
    (_label, rule) => {
      const fixture = PAIR_FIXTURES[`${rule.cause}>${rule.symptom}`] as string;

      // Both rules fire in isolation, so the symptom really is being removed
      // rather than never happening.
      expect(fire(rule.cause, fixture).length, `${rule.cause} should fire alone`).toBeGreaterThan(0);
      expect(fire(rule.symptom, fixture).length, `${rule.symptom} should fire alone`).toBeGreaterThan(0);

      const reported = codes(detect(fixture));
      expect(reported, `${rule.cause} should survive`).toContain(rule.cause);
      expect(reported, `${rule.symptom} should be suppressed`).not.toContain(rule.symptom);
    },
  );

  it('resolves a chain in one pass rather than orphaning the middle finding', () => {
    // No clicks -> no conversions -> no conversion rate. Only the first speaks.
    const chained = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Silent,60000,0,500,0,0',
      'Main,60000,3000,600,60,6000',
    );
    const reported = codes(detect(chained));
    expect(reported).toContain('IMPRESSIONS_NO_CLICKS');
    expect(reported).not.toContain('SPEND_NO_CONVERSIONS');
    expect(reported).not.toContain('LOW_CONVERSION_RATE_VS_ACCOUNT');
  });

  it('suppresses only where the cause covers the same campaign', () => {
    const findings: Finding[] = [
      {
        code: 'IMPRESSIONS_NO_CLICKS',
        title: 'cause',
        severity: 'medium',
        explanation: '',
        affectedCampaigns: ['A'],
        evidence: [],
        relatedRecommendations: [],
        limitations: [],
      },
      {
        code: 'LOW_CTR_VS_ACCOUNT',
        title: 'symptom elsewhere',
        severity: 'medium',
        explanation: '',
        affectedCampaigns: ['B'],
        evidence: [],
        relatedRecommendations: [],
        limitations: [],
      },
    ];
    expect(codes(applySuppressions(findings))).toEqual(['IMPRESSIONS_NO_CLICKS', 'LOW_CTR_VS_ACCOUNT']);
  });

  it('leaves a single rule run untouched, because nothing can be a symptom on its own', () => {
    const fixture = PAIR_FIXTURES['SPEND_NO_CONVERSIONS>LOW_CONVERSION_RATE_VS_ACCOUNT'] as string;
    expect(codes(fire('LOW_CONVERSION_RATE_VS_ACCOUNT', fixture))).toEqual([
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
    ]);
  });
});

/* ================================================================ *
 * Performance guard
 * ================================================================ */

describe('comparePerformance', () => {
  const stats = (overrides: Partial<ReturnType<typeof accountStats>>) =>
    ({ ...accountStats(parseReport(REGRESSION)), ...overrides }) as ReturnType<typeof accountStats>;

  it('prefers return on ad spend, which knows one conversion can be worth more than another', () => {
    const verdict = comparePerformance(stats({ roas: 4, cpa: 100 }), stats({ roas: 2, cpa: 10 }));
    expect(verdict).toMatchObject({ verdict: 'at_least_as_good', basis: 'roas' });
  });

  it('falls back to cost per conversion when no value was exported', () => {
    const verdict = comparePerformance(stats({ roas: null, cpa: 5 }), stats({ roas: null, cpa: 10 }));
    expect(verdict).toMatchObject({ verdict: 'at_least_as_good', basis: 'cpa' });
  });

  it('answers unknown — never "fine" — when the file carries no conversion data', () => {
    const verdict = comparePerformance(stats({ roas: null, cpa: null }), stats({ roas: null, cpa: null }));
    expect(verdict).toMatchObject({ verdict: 'unknown', basis: null });
  });

  it('answers unknown when there is no rest of the account to compare against', () => {
    expect(comparePerformance(stats({}), null)).toMatchObject({ verdict: 'unknown' });
  });
});

/* ================================================================ *
 * Small samples
 * ================================================================ */

describe('small samples', () => {
  const tiny = csv(
    'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
    'Tiny,50,1,60,1,10',
    'Main,60000,3000,600,60,6000',
  );

  it.each([
    'LOW_CTR_VS_ACCOUNT',
    'HIGH_CPA_VS_ACCOUNT',
    'HIGH_CPC_VS_ACCOUNT',
    'LOW_CONVERSION_RATE_VS_ACCOUNT',
  ] as DetectionCode[])('does not let a 50-impression campaign trigger %s', (code) => {
    const findings = fire(code, tiny);
    expect(findings.flatMap((finding) => finding.affectedCampaigns)).not.toContain('Tiny');
  });

  it('names no rate rule against the tiny campaign in a full run', () => {
    const rateCodes = new Set([
      'LOW_CTR_VS_ACCOUNT',
      'HIGH_CPA_VS_ACCOUNT',
      'HIGH_CPC_VS_ACCOUNT',
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
    ]);
    for (const finding of detect(tiny)) {
      if (!rateCodes.has(finding.code)) continue;
      expect(finding.affectedCampaigns).not.toContain('Tiny');
    }
  });
});

/* ================================================================ *
 * Export hygiene
 * ================================================================ */

describe('export hygiene', () => {
  it('excludes the totals row the parser drops, so shares are not halved', () => {
    const withTotals = csv(
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Generic,7000,100,400.00,0,0.00',
      'Brand,10888,476,245.12,8,993.48',
      'Total,17888,576,645.12,8,993.48',
    );
    const account = accountStats(parseReport(withTotals));
    expect(account.cost).toBeCloseTo(645.12, 6);
    expect((account.ctr as number).toFixed(2)).toBe('3.22');
    const findings = detect(withTotals);
    expect(findings.flatMap((finding) => finding.affectedCampaigns)).not.toContain('Total');
    expect(codes(findings)).toContain('SPEND_CONCENTRATION');
  });

  it('handles a zero-click account without dividing by zero', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Brand,1000,0,0,0');
    expect(accountStats(parseReport(report)).cpc).toBeNull();
    expect(() => detect(report)).not.toThrow();
    expect(codes(detect(report))).toContain('IMPRESSIONS_NO_CLICKS');
  });

  it('handles an account with no impressions at all', () => {
    const report = csv('Campaign,Impressions,Clicks,Cost,Conversions', 'Paused,0,0,0,0', 'Off,0,0,0,0');
    expect(accountStats(parseReport(report)).ctr).toBeNull();
    const findings = detect(report);
    expect(codes(findings)).toContain('ZERO_IMPRESSIONS');
    expect(codes(findings)).not.toContain('LOW_CTR_VS_ACCOUNT');
  });
});

describe('thresholds', () => {
  it('publishes every multiplier and minimum the rules use', () => {
    expect(DETECTION_THRESHOLDS).toMatchObject({
      spendConcentrationShare: 0.5,
      spendNoConversionsMinExpectedConversions: 1,
      spendNoConversionsHighSeverityExpectedConversions: 3,
      spendNoConversionsMinAccountSpendShare: 0.01,
      lowCtrMultiplier: 0.5,
      lowCtrMinImpressions: 100,
      highCpaMultiplier: 2,
      highCpaMinAccountConversions: 3,
      highCpaMinCampaignClicks: 50,
      highCpcMultiplier: 2,
      highCpcMinClicks: 50,
      lowConversionRateMultiplier: 0.5,
      lowConversionRateMinClicks: 50,
      impressionsNoClicksMinImpressions: 1000,
      impressionsNoClicksUnlikelihood: 0.001,
      negativeValueEvidenceLimit: 10,
    });
  });

  it('does not mutate the shared defaults when a caller overrides one', () => {
    detect(REGRESSION, { thresholds: { spendConcentrationShare: 0.01 } });
    expect(DETECTION_THRESHOLDS.spendConcentrationShare).toBe(0.5);
  });
});

/* ================================================================ *
 * The rule registry — spec §8
 * ================================================================ */

/**
 * Every finding every rule can produce, on both platforms. The parity suite
 * above proves these fixtures reach all fourteen rules, so a claim made about
 * this corpus is a claim made about the whole engine.
 */
function everyFinding(): { platform: Platform; code: DetectionCode; finding: Finding }[] {
  const out: { platform: Platform; code: DetectionCode; finding: Finding }[] = [];
  for (const platform of PLATFORMS) {
    for (const fixture of PARITY_FIXTURES) {
      const text = platformCsv(platform, fixture.columns, fixture.rows);
      for (const code of DETECTION_CODES) {
        for (const finding of fire(code, text, { platform })) out.push({ platform, code, finding });
      }
    }
  }
  return out;
}

const EVERY_FINDING = everyFinding();

describe('rule registry', () => {
  it('has one entry per code and is the same array the old export names', () => {
    expect(DETECTION_RULE_REGISTRY.map((rule) => rule.code).sort()).toEqual([...DETECTION_CODES].sort());
    expect(DETECTION_RULES).toBe(DETECTION_RULE_REGISTRY);
    expect(Object.keys(DETECTION_RULE_BY_CODE).sort()).toEqual([...DETECTION_CODES].sort());
  });

  it('gives every rule a unique, versioned id whose suffix matches its version', () => {
    const ids = DETECTION_RULE_REGISTRY.map((rule) => rule.ruleId);
    expect(new Set(ids).size, 'two rules share a ruleId').toBe(ids.length);
    for (const rule of DETECTION_RULE_REGISTRY) {
      expect(rule.ruleId, `${rule.code}`).toMatch(/^DET-[A-Z0-9-]+@\d+$/);
      expect(rule.ruleId.endsWith(`@${rule.version}`), `${rule.ruleId} vs version ${rule.version}`).toBe(
        true,
      );
    }
  });

  it('keeps ruleId and code as separate identities', () => {
    // The display code is what recommendations and the frontend reference, so
    // it must never be derived from, or replaced by, the versioned id.
    for (const rule of DETECTION_RULE_REGISTRY) {
      expect(rule.ruleId).not.toBe(rule.code);
    }
  });

  it('describes itself: name, description, confidence rule, category', () => {
    for (const rule of DETECTION_RULE_REGISTRY) {
      expect(rule.name.length, `${rule.code} name`).toBeGreaterThan(0);
      expect(rule.description.length, `${rule.code} description`).toBeGreaterThan(20);
      expect(rule.confidenceRule.length, `${rule.code} confidenceRule`).toBeGreaterThan(20);
      expect(FINDING_CATEGORIES, `${rule.code} category`).toContain(rule.category);
    }
  });

  it('states platform, campaign-type and industry applicability as data, not as an assumption', () => {
    for (const rule of DETECTION_RULE_REGISTRY) {
      // All fourteen apply to both platforms today, and that is written down
      // rather than inferred from the absence of a check.
      expect([...rule.platforms].sort(), `${rule.code}`).toEqual([...PLATFORMS].sort());
      // null means "any". No rule is campaign-type or industry specific, and
      // an empty array would say the opposite.
      expect(rule.campaignTypes, `${rule.code} campaignTypes`).toBeNull();
      expect(rule.industries, `${rule.code} industries`).toBeNull();
    }
  });

  it('names only real metrics, real columns and real threshold keys', () => {
    const thresholdKeys = Object.keys(DETECTION_THRESHOLDS);
    for (const rule of DETECTION_RULE_REGISTRY) {
      if (rule.metric !== null) expect(METRICS, `${rule.code} metric`).toContain(rule.metric);
      for (const metric of rule.requiredMetrics) {
        expect(METRICS, `${rule.code} requiredMetrics`).toContain(metric);
      }
      for (const threshold of rule.thresholds) {
        expect(THRESHOLD_KINDS, `${rule.code} threshold kind`).toContain(threshold.kind);
        expect(threshold.describes.length, `${rule.code} threshold describes`).toBeGreaterThan(20);
        if (threshold.key !== null) {
          expect(thresholdKeys, `${rule.code} threshold key ${threshold.key}`).toContain(threshold.key);
        }
      }
      for (const minimum of rule.minimumData) {
        expect(minimum.why.length, `${rule.code} minimumData why`).toBeGreaterThan(20);
        if (minimum.key !== null) {
          expect(thresholdKeys, `${rule.code} minimumData key ${minimum.key}`).toContain(minimum.key);
        }
      }
      expect(rule.recommendationCode, `${rule.code}`).toMatch(/^REC_[A-Z_]+$/);
      expect(rule.thresholds.length, `${rule.code} declares no threshold at all`).toBeGreaterThan(0);
    }
  });

  it('derives the published maps from the registry rather than repeating them', () => {
    for (const rule of DETECTION_RULE_REGISTRY) {
      expect(DETECTION_RULE_METRICS[rule.code]).toBe(rule.metric);
      expect(DETECTION_RECOMMENDATION_CODES[rule.code]).toEqual([rule.recommendationCode]);
    }
    // A copy would survive a rule being removed from the registry; a
    // derivation cannot.
    expect(Object.keys(DETECTION_RULE_METRICS).sort()).toEqual(
      DETECTION_RULE_REGISTRY.map((rule) => rule.code).sort(),
    );
  });

  it('honours its own requiredColumns: no conversions column, no conversion-dependent rule', () => {
    const noConversions = platformCsv('google_ads', ['campaign', 'impressions', 'clicks', 'cost'], [
      ['One', 60000, 3000, 600],
      ['Two', 60000, 300, 3000],
    ]);
    for (const rule of DETECTION_RULE_REGISTRY) {
      if (!rule.requiredColumns.includes('conversions')) continue;
      expect(
        fire(rule.code, noConversions).length,
        `${rule.code} declares it needs a conversions column but spoke without one`,
      ).toBe(0);
    }
  });

  it('points every finding at its rule', () => {
    for (const { code, finding } of EVERY_FINDING) {
      expect(finding.ruleId).toBe(DETECTION_RULE_BY_CODE[code].ruleId);
      expect(finding.category).toBe(DETECTION_RULE_BY_CODE[code].category);
      expect(finding.metric).toBe(DETECTION_RULE_BY_CODE[code].metric);
      expect(finding.relatedRecommendations).toEqual([DETECTION_RULE_BY_CODE[code].recommendationCode]);
    }
  });

  it('declares a set version that says what moved', () => {
    expect(RULE_REGISTRY_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

/* ================================================================ *
 * The threshold census — how much of this engine is judgement
 * ================================================================ */

describe('threshold provenance', () => {
  /**
   * Asserted as an exact tally, not a range. The number is the point: if a
   * threshold is reclassified, that is a claim about the world changing and it
   * should be a deliberate edit here, not a silent drift in a file nobody
   * re-reads.
   */
  it('classifies all 29 thresholds, and most of them are numbers we chose', () => {
    expect(DETECTION_THRESHOLD_KIND_COUNTS).toEqual({
      hard_constraint: 3,
      mathematical: 10,
      statistical: 1,
      internal_heuristic: 15,
      published_benchmark: 0,
    });
    const total = Object.values(DETECTION_THRESHOLD_KIND_COUNTS).reduce((a, b) => a + b, 0);
    expect(total).toBe(DETECTION_RULE_REGISTRY.reduce((n, rule) => n + rule.thresholds.length, 0));
    expect(DETECTION_THRESHOLD_KIND_COUNTS.internal_heuristic).toBeGreaterThan(total / 2);
  });

  it('claims no published benchmark anywhere, because this file has none', () => {
    // The header of detection.ts promises exactly this. The census is where
    // the promise becomes checkable.
    expect(DETECTION_THRESHOLD_KIND_COUNTS.published_benchmark).toBe(0);
  });

  it('calls a threshold statistical only where it derives from the account itself', () => {
    const statistical = DETECTION_RULE_REGISTRY.flatMap((rule) =>
      rule.thresholds.filter((threshold) => threshold.kind === 'statistical').map((t) => t.key),
    );
    // One, and it is the zero-click improbability, whose p comes from the rest
    // of the account's measured click rate. Every multiplier in this file is a
    // ratio we picked and is labelled internal_heuristic.
    expect(statistical).toEqual(['impressionsNoClicksUnlikelihood']);
  });

  it('never labels a tunable multiplier as anything but a heuristic', () => {
    // A multiplier compares a campaign with its own account against a ratio we
    // typed in. There is no reading of that which is statistical.
    const declared = DETECTION_RULE_REGISTRY.flatMap((rule) =>
      rule.thresholds.filter((threshold) => threshold.key !== null && /Multiplier$/.test(threshold.key)),
    );
    const configured = Object.keys(DETECTION_THRESHOLDS).filter((key) => /Multiplier$/.test(key));
    expect([...new Set(declared.map((threshold) => threshold.key))].sort()).toEqual(configured.sort());
    for (const threshold of declared) expect(threshold.kind, `${threshold.key}`).toBe('internal_heuristic');
  });
});

/* ================================================================ *
 * Confidence — spec §2.B
 * ================================================================ */

describe('confidenceFor', () => {
  it('grades an arithmetic impossibility high, whatever the sample', () => {
    expect(confidenceFor({ thresholdKind: 'hard_constraint', comparison: 'internal', sample: null })).toBe(
      'high',
    );
    expect(
      confidenceFor({ thresholdKind: 'hard_constraint', comparison: 'none', sample: { observed: 1, floor: 1 } }),
    ).toBe('high');
  });

  it('grades a definition high: a missing column is not an estimate', () => {
    expect(confidenceFor({ thresholdKind: 'mathematical', comparison: 'none', sample: null })).toBe('high');
  });

  it('grades a heuristic ratio at the minimum sample floor low', () => {
    expect(
      confidenceFor({
        thresholdKind: 'internal_heuristic',
        comparison: 'internal',
        sample: { observed: 100, floor: 100 },
      }),
    ).toBe('low');
  });

  it('lifts a heuristic to medium once the sample clears the solid multiple', () => {
    const floor = 100;
    expect(
      confidenceFor({
        thresholdKind: 'internal_heuristic',
        comparison: 'internal',
        sample: { observed: floor * CONFIDENCE_SOLID_SAMPLE_MULTIPLE, floor },
      }),
    ).toBe('medium');
  });

  it('NEVER lifts a heuristic to high, however large the sample', () => {
    // The spec calls this out by name. A number we chose does not become
    // correct by being measured on more rows.
    for (const observed of [300, 3_000, 30_000, 3_000_000]) {
      expect(
        confidenceFor({
          thresholdKind: 'internal_heuristic',
          comparison: 'internal',
          sample: { observed, floor: 100 },
        }),
      ).not.toBe('high');
    }
  });

  it('caps an internally-derived statistic at medium: an account cannot corroborate itself', () => {
    const strong = { observed: 1000 * CONFIDENCE_STRONG_SAMPLE_MULTIPLE, floor: 1000 };
    expect(confidenceFor({ thresholdKind: 'statistical', comparison: 'internal', sample: strong })).toBe(
      'medium',
    );
    // The same statistic against an external source could carry a high claim.
    expect(confidenceFor({ thresholdKind: 'statistical', comparison: 'benchmark', sample: strong })).toBe(
      'high',
    );
  });

  it('treats a rule with no sample floor as the weakest version of its claim', () => {
    expect(confidenceFor({ thresholdKind: 'internal_heuristic', comparison: 'internal', sample: null })).toBe(
      'low',
    );
  });
});

describe('finding confidence', () => {
  it('gives every finding a level from the contract vocabulary', () => {
    for (const { code, finding } of EVERY_FINDING) {
      expect(CONFIDENCE_LEVELS, `${code}`).toContain(finding.confidence);
    }
  });

  /**
   * The old version of this test asserted that no `internal_heuristic` finding
   * reaches high confidence, and it was wrong about which claim the cap
   * belongs to. The cutoff being a number we chose limits how far the CUTOFF
   * can be trusted. It says nothing about whether 9/1,100 is 0.82%, and
   * discounting the division for the sins of the cutoff is what produced "0 of
   * 7 findings rest on high-confidence evidence" over a report of exact sums.
   */
  it('still caps a heuristic cutoff at medium — in the threshold judgement, not the evidence', () => {
    for (const { code, finding } of EVERY_FINDING) {
      if (finding.thresholdKind !== 'internal_heuristic') continue;
      const judgement = confidenceFor({
        thresholdKind: finding.thresholdKind,
        comparison: finding.comparisonBasis === null ? 'none' : 'internal',
        sample: null,
      });
      expect(judgement, `${code}`).not.toBe('high');
    }
  });

  it('lets a heuristic finding carry high EVIDENCE when the arithmetic is exact and the sample is there', () => {
    // The regression, stated as a count: before the split this list was empty
    // for every account, however much data the account had.
    const strong = EVERY_FINDING.filter(
      ({ finding }) => finding.thresholdKind === 'internal_heuristic' && finding.confidence === 'high',
    );
    expect(strong.length).toBeGreaterThan(0);
    for (const { code, finding } of strong) {
      expect(finding.confidenceBasis?.benchmark, `${code}`).toBe('not_applicable');
    }
  });

  it('reports every hard constraint and every definition as high confidence', () => {
    for (const { code, finding } of EVERY_FINDING) {
      if (finding.thresholdKind !== 'hard_constraint' && finding.thresholdKind !== 'mathematical') continue;
      expect(finding.confidence, `${code}`).toBe('high');
    }
  });

  it('marks the zero-click finding statistical only when the account made the zero improbable', () => {
    // 60,000 impressions beside a healthy account: the improbability sentence
    // fires, and the finding says its threshold came from the distribution.
    const unlikely = fire(
      'IMPRESSIONS_NO_CLICKS',
      csv(
        'Campaign,Impressions,Clicks,Cost,Conversions',
        'Silent,60000,0,500,0',
        'Healthy,60000,3000,600,60',
      ),
    )[0];
    expect(unlikely?.thresholdKind).toBe('statistical');
    // 60,000 impressions against a 1,000 floor, and the zero is counted rather
    // than estimated: the OBSERVATION is as well evidenced as this file gets.
    // That the cutoff is distribution-derived and internal is a separate
    // claim, and it lives in the threshold judgement below.
    expect(unlikely?.confidence).toBe('high');
    expect(unlikely?.confidenceBasis?.evidence).toBe('high');
    expect(
      confidenceFor({ thresholdKind: 'statistical', comparison: 'internal', sample: { observed: 60000, floor: 1000 } }),
    ).toBe('medium');

    // With nothing to compare against, the same rule is back on its chosen
    // impression floor and says so.
    const alone = fire('IMPRESSIONS_NO_CLICKS', csv('Campaign,Impressions,Clicks,Cost', 'Silent,1000,0,500'))[0];
    expect(alone?.thresholdKind).toBe('internal_heuristic');
    expect(alone?.comparisonBasis).toBeNull();
    expect(alone?.confidence).toBe('low');
  });
});

/* ================================================================ *
 * Confidence, split into three — the "0 of 7 findings" regression
 * ================================================================ */

/**
 * The shape of the report that produced the defect: a campaign converting at a
 * fraction of the rest of the account, on more than a thousand clicks, with no
 * industry benchmark anywhere in the file.
 *
 * Numbers chosen so the three conversion-efficiency rules all fire on one
 * campaign and nothing else does — the spend share is 49.4%, just under the
 * concentration cutoff, and both campaigns click through at roughly the same
 * rate.
 */
const EXACT_ARITHMETIC_NO_BENCHMARK = csv(
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Search - Food Delivery,30000,1100,40000,9,4500',
  'Search - Groceries,90000,3240,41000,179,89500',
);

describe('confidence dimensions', () => {
  /**
   * THE regression. "Search - Food Delivery converts 0.82% of its clicks
   * (9/1,100) against 5.52% for the rest of the account (179/3,240)" is a
   * division, not an estimate, and the account carries no benchmark at all.
   * Before the split this finding was `medium`, and seven like it produced
   * "0 of 7 findings rest on high-confidence evidence" over a report of exact
   * sums.
   */
  it('grades an exact division on a healthy sample as HIGH evidence with NO benchmark', () => {
    const finding = fire('LOW_CONVERSION_RATE_VS_ACCOUNT', EXACT_ARITHMETIC_NO_BENCHMARK)[0];
    expect(finding?.affectedCampaigns).toEqual(['Search - Food Delivery']);
    expect(finding?.explanation).toContain('0.82%');
    expect(finding?.explanation).toContain('5.52%');

    const basis = finding!.confidenceBasis!;
    expect(basis.evidence).toBe('high');
    // Not `low`, not `insufficient_data`: no benchmark was involved, which is
    // a different statement from a benchmark that is weak.
    expect(basis.benchmark).toBe('not_applicable');
    expect(basis.causal).toBe('low');
    // And the field consumers read is the evidence level, not an average.
    expect(finding!.confidence).toBe('high');
  });

  it('does not let the absent benchmark touch the evidence level', () => {
    const finding = fire('LOW_CONVERSION_RATE_VS_ACCOUNT', EXACT_ARITHMETIC_NO_BENCHMARK)[0]!;
    // Same rule, same figure, graded against each dimension's own question.
    // The disagreement between these two numbers IS the fix: the cutoff is a
    // ratio we chose and cannot be trusted past `medium`; the division it was
    // applied to is certain.
    expect(finding.confidenceBasis!.evidence).toBe('high');
    expect(
      confidenceFor({ thresholdKind: finding.thresholdKind, comparison: 'internal', sample: { observed: 1100, floor: 50 } }),
    ).toBe('medium');
    expect(finding.confidenceBasis!.benchmarkReason).toMatch(/not a benchmark/i);
  });

  it('gives every finding all three dimensions, each with a sentence behind it', () => {
    for (const { code, platform, finding } of EVERY_FINDING) {
      const where = `${code} on ${platform}`;
      const basis = finding.confidenceBasis;
      expect(basis, where).toBeDefined();
      expect([...CONFIDENCE_LEVELS, 'insufficient_data'], where).toContain(basis!.evidence);
      expect([...CONFIDENCE_LEVELS, 'insufficient_data', 'not_applicable'], where).toContain(
        basis!.benchmark,
      );
      expect([...CONFIDENCE_LEVELS, 'insufficient_data'], where).toContain(basis!.causal);
      // A classification with no reason attached is a guess wearing a label.
      for (const [field, reason] of [
        ['evidenceReason', basis!.evidenceReason],
        ['benchmarkReason', basis!.benchmarkReason],
        ['causalReason', basis!.causalReason],
      ] as const) {
        expect(reason, `${where}.${field}`).toBeTruthy();
        expect(reason.trim().length, `${where}.${field}`).toBeGreaterThan(20);
      }
    }
  });

  it('keeps Finding.confidence exactly equal to the evidence dimension', () => {
    // The redefinition, asserted rather than left to a comment. `confidence`
    // is evidence strength and nothing else.
    for (const { code, finding } of EVERY_FINDING) {
      const evidence = finding.confidenceBasis!.evidence;
      expect(finding.confidence, `${code}`).toBe(evidence === 'insufficient_data' ? 'low' : evidence);
    }
  });

  it('reports causal confidence as LOW wherever a cause is inferred, and says what is missing', () => {
    const inferred = EVERY_FINDING.filter(
      ({ finding }) =>
        finding.thresholdKind !== 'hard_constraint' &&
        finding.code !== 'MISSING_CONVERSION_TRACKING' &&
        finding.code !== 'MISSING_CONVERSION_VALUE',
    );
    expect(inferred.length).toBeGreaterThan(0);
    for (const { code, platform, finding } of inferred) {
      const where = `${code} on ${platform}`;
      expect(finding.confidenceBasis!.causal, where).toBe('low');
      // The sentence must name the thing the export does not carry, not just
      // decline to answer.
      expect(finding.confidenceBasis!.causalReason, where).toBe(
        CAUSAL_LIMITS[platform][finding.category],
      );
      expect(finding.confidenceBasis!.causalReason.length, where).toBeGreaterThan(40);
    }
  });

  it('is the only thing low about a low-conversion-rate finding', () => {
    // Stated as a sentence because it is the claim the product makes: we are
    // sure what happened, we chose the line that called it a problem, and we
    // do not know why. Three answers, not one hedge.
    const finding = fire('LOW_CONVERSION_RATE_VS_ACCOUNT', EXACT_ARITHMETIC_NO_BENCHMARK)[0]!;
    expect(finding.confidenceBasis!.causalReason).toMatch(/does not prove/i);
    expect(finding.confidenceBasis!.evidenceReason).toMatch(/exact calculation/i);
  });

  it('grades a hard constraint HIGH on evidence AND on cause', () => {
    const finding = fire(
      'CLICKS_NO_IMPRESSIONS',
      csv('Campaign,Impressions,Clicks,Cost', 'Ghost,0,40,80', 'Healthy,60000,3000,600'),
    )[0];
    expect(finding?.thresholdKind).toBe('hard_constraint');
    const basis = finding!.confidenceBasis!;
    // The file contradicts itself, and the contradiction IS the mechanism:
    // there is no inference between the observation and its cause to be wrong
    // about. This is the one case where a cause may be claimed outright.
    expect(basis.evidence).toBe('high');
    expect(basis.causal).toBe('high');
    expect(basis.causalReason).toMatch(/mechanism IS the observation/i);
  });

  it('claims a cause for an absent column, and only for an absent column', () => {
    const missing = fire(
      'MISSING_CONVERSION_TRACKING',
      csv('Campaign,Impressions,Clicks,Cost', 'One,60000,3000,600'),
    )[0]!;
    expect(missing.confidenceBasis!.causal).toBe('high');
    expect(missing.confidenceBasis!.evidence).toBe('high');

    // A campaign that did not serve is also a `mathematical` finding, and it
    // deliberately does NOT claim to know why. Absence of impressions is not
    // absence of a column.
    const idle = fire('ZERO_IMPRESSIONS', csv('Campaign,Impressions,Clicks,Cost', 'Paused,0,0,0'))[0]!;
    expect(idle.thresholdKind).toBe('mathematical');
    expect(idle.confidenceBasis!.evidence).toBe('high');
    expect(idle.confidenceBasis!.causal).toBe('low');
  });

  it('distinguishes "no benchmark was needed" from "the benchmark is weak"', () => {
    const base = {
      thresholdKind: 'internal_heuristic',
      category: 'performance_efficiency',
      causalLimits: CAUSAL_LIMITS.google_ads,
      sample: { observed: 1000, floor: 50 },
    } as const;

    // Never needed one.
    expect(assessConfidence({ ...base, comparison: 'none' }).benchmark).toBe('not_applicable');
    expect(assessConfidence({ ...base, comparison: 'internal' }).benchmark).toBe('not_applicable');

    // Needed one and could not substantiate it. A different answer, and the
    // one that should actually make a reader trust the comparison less.
    const sought = assessConfidence({ ...base, comparison: 'benchmark', comparisonValue: null });
    expect(sought.benchmark).toBe('insufficient_data');
    expect(sought.benchmarkReason).toMatch(/none could be substantiated/i);
    // The evidence is untouched by either answer. That is the whole point.
    expect(sought.evidence).toBe('high');

    // Had one, from a cited source.
    const cited = assessConfidence({
      ...base,
      thresholdKind: 'published_benchmark',
      comparison: 'benchmark',
      comparisonValue: 3.4,
    });
    expect(cited.benchmark).toBe('high');
    expect(cited.benchmarkReason).toMatch(/cited external source/i);
  });

  it('calls an observation with an unreadable field under it insufficient_data, not low', () => {
    // "Missing stays missing": a figure the export could not supply is not a
    // weakly-evidenced observation, it is an unsupported one.
    const assessment = assessConfidence({
      thresholdKind: 'internal_heuristic',
      comparison: 'internal',
      category: 'conversion_performance',
      causalLimits: CAUSAL_LIMITS.google_ads,
      sample: { observed: 1000, floor: 50 },
      observedFrom: [12, null],
    });
    expect(assessment.evidence).toBe('insufficient_data');
    expect(assessment.evidenceReason).toMatch(/could not be read/i);
  });

  it('scales evidence with the sample and nothing else', () => {
    const basis = (observed: number) =>
      assessConfidence({
        thresholdKind: 'internal_heuristic',
        comparison: 'internal',
        category: 'conversion_performance',
        causalLimits: CAUSAL_LIMITS.google_ads,
        sample: { observed, floor: 100 },
      });
    expect(basis(100).evidence).toBe('low');
    expect(basis(100 * CONFIDENCE_SOLID_SAMPLE_MULTIPLE).evidence).toBe('medium');
    expect(basis(100 * CONFIDENCE_STRONG_SAMPLE_MULTIPLE).evidence).toBe('high');
    // The benchmark and the cause do not move with it: they are answering
    // different questions and a bigger sample is not an answer to either.
    for (const observed of [100, 300, 1000, 100_000]) {
      expect(basis(observed).benchmark).toBe('not_applicable');
      expect(basis(observed).causal).toBe('low');
    }
  });

  it('quotes no figure it did not measure', () => {
    // `inferred` exists in the vocabulary and no rule uses it for its own
    // observation. Asserted, so the claim in the comment stays true.
    expect([...EVIDENCE_DERIVATIONS]).toEqual(['observed', 'arithmetic', 'inferred']);
    for (const { code, finding } of EVERY_FINDING) {
      expect(finding.confidenceBasis!.evidenceReason, `${code}`).not.toMatch(/projected/i);
    }
  });

  it('publishes a causal limit for every category, on every platform', () => {
    for (const platform of PLATFORMS) {
      expect(Object.keys(CAUSAL_LIMITS[platform]).sort()).toEqual([...FINDING_CATEGORIES].sort());
      for (const [category, sentence] of Object.entries(CAUSAL_LIMITS[platform])) {
        expect(sentence.length, `${platform}.${category}`).toBeGreaterThan(40);
      }
    }
  });
});

/* ================================================================ *
 * Traceability fields — spec §2.B
 * ================================================================ */

describe('finding traceability', () => {
  it('populates every traceability field on every finding of every rule', () => {
    expect(EVERY_FINDING.length).toBeGreaterThan(0);
    expect(new Set(EVERY_FINDING.map(({ code }) => code)).size).toBe(DETECTION_CODES.length);
    for (const { code, platform, finding } of EVERY_FINDING) {
      const where = `${code} on ${platform}`;
      expect(finding.ruleId, where).toBeDefined();
      expect(finding.category, where).toBeDefined();
      expect(finding.confidence, where).toBeDefined();
      expect(finding.thresholdKind, where).toBeDefined();
      // These four are nullable but must be PRESENT: `undefined` means a rule
      // forgot, `null` means the rule looked and there was nothing there.
      expect('metric' in finding, where).toBe(true);
      expect('observedValue' in finding, where).toBe(true);
      expect('comparisonValue' in finding, where).toBe(true);
      expect('comparisonBasis' in finding, where).toBe(true);
    }
  });

  it('carries raw numbers, not formatted strings', () => {
    for (const { code, finding } of EVERY_FINDING) {
      for (const [label, value] of [
        ['observedValue', finding.observedValue],
        ['comparisonValue', finding.comparisonValue],
      ] as const) {
        if (value === null || value === undefined) continue;
        expect(typeof value, `${code}.${label}`).toBe('number');
        expect(Number.isFinite(value), `${code}.${label} is ${value}`).toBe(true);
      }
      // The display copy stays in evidence, where it belongs.
      expect(finding.evidence.length).toBeGreaterThan(0);
    }
  });

  it('names what it compared against, or admits it compared nothing', () => {
    const comparesNothing: DetectionCode[] = [
      'MISSING_CONVERSION_TRACKING',
      'MISSING_CONVERSION_VALUE',
      'ZERO_IMPRESSIONS',
    ];
    for (const { code, finding } of EVERY_FINDING) {
      if (comparesNothing.includes(code)) {
        expect(finding.comparisonBasis, `${code} compared something`).toBeNull();
        expect(finding.comparisonValue, `${code} compared something`).toBeNull();
        continue;
      }
      if (finding.comparisonBasis === null) {
        // Allowed, but only where the rule genuinely had no reference.
        expect(finding.comparisonValue, `${code} has a value with no basis`).toBeNull();
        continue;
      }
      expect(finding.comparisonBasis!.length, `${code}`).toBeGreaterThan(0);
    }
  });

  it('says "rest of account (weighted)" on every rule that compares against the rest of the account', () => {
    const versusAccount: DetectionCode[] = [
      'LOW_CTR_VS_ACCOUNT',
      'HIGH_CPA_VS_ACCOUNT',
      'HIGH_CPC_VS_ACCOUNT',
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
    ];
    const seen = new Set<string>();
    for (const { code, finding } of EVERY_FINDING) {
      if (!versusAccount.includes(code)) continue;
      seen.add(code);
      expect(finding.comparisonBasis, `${code}`).toBe('rest of account (weighted)');
      expect(typeof finding.comparisonValue, `${code}`).toBe('number');
    }
    expect([...seen].sort()).toEqual([...versusAccount].sort());
  });

  it('puts the observed and reference figures in the finding, matching the evidence', () => {
    const ctr = detect(REGRESSION).find((finding) => finding.code === 'LOW_CTR_VS_ACCOUNT');
    expect(ctr?.observedValue).toBeCloseTo((100 / 7000) * 100, 6);
    expect(ctr?.comparisonValue).toBeCloseTo((476 / 10888) * 100, 6);
    // Same numbers the user reads, before formatting.
    expect(`${(ctr!.observedValue as number).toFixed(2)}%`).toBe(evidenceValue(ctr, 'Campaign CTR'));
    expect(`${(ctr!.comparisonValue as number).toFixed(2)}%`).toBe(
      evidenceValue(ctr, 'Rest of account CTR (weighted)'),
    );
  });
});

/* ================================================================ *
 * Normalization — spec §4, and the idempotence invariant of §11.F
 * ================================================================ */

/** The basis every `*_VS_ACCOUNT` rule names, so stubs can be grouped like real findings. */
const REST_OF_ACCOUNT = 'rest of account (weighted)';

function stubFinding(
  code: DetectionCode,
  affectedCampaigns: string[],
  overrides: Partial<Finding> = {},
): Finding {
  const rule = DETECTION_RULE_BY_CODE[code];
  return {
    code,
    title: code,
    severity: rule.severity,
    explanation: code,
    affectedCampaigns,
    evidence: [{ label: 'stub', value: 'stub' }],
    relatedRecommendations: [rule.recommendationCode],
    limitations: ['stub'],
    ruleId: rule.ruleId,
    category: rule.category,
    confidence: 'low',
    metric: rule.metric,
    observedValue: null,
    comparisonValue: null,
    comparisonBasis: null,
    thresholdKind: rule.thresholds[0]!.kind,
    ...overrides,
  };
}

describe('normalizeFindings', () => {
  it('runs on a hand-built list, with no CSV and no detector involved', () => {
    const input = [stubFinding('IMPRESSIONS_NO_CLICKS', ['A']), stubFinding('LOW_CTR_VS_ACCOUNT', ['A'])];
    expect(codes(normalizeFindings(input))).toEqual(['IMPRESSIONS_NO_CLICKS']);
  });

  it('records what the surviving finding absorbed, by rule id', () => {
    const input = [stubFinding('IMPRESSIONS_NO_CLICKS', ['A']), stubFinding('LOW_CTR_VS_ACCOUNT', ['A'])];
    const [survivor] = normalizeFindings(input);
    expect(survivor!.supersedes).toEqual([DETECTION_RULE_BY_CODE.LOW_CTR_VS_ACCOUNT.ruleId]);
  });

  it('attributes a whole suppression chain to the finding that actually survives', () => {
    // IMPRESSIONS_NO_CLICKS explains SPEND_NO_CONVERSIONS, which explains
    // LOW_CONVERSION_RATE_VS_ACCOUNT. The middle link is dropped, so without a
    // walk up the chain the last one would be absorbed by something the reader
    // never sees — which is the same as not being accounted for.
    const input = [
      stubFinding('IMPRESSIONS_NO_CLICKS', ['A']),
      stubFinding('SPEND_NO_CONVERSIONS', ['A']),
      stubFinding('LOW_CONVERSION_RATE_VS_ACCOUNT', ['A']),
      stubFinding('LOW_CTR_VS_ACCOUNT', ['A']),
    ];
    const normalized = normalizeFindings(input);
    expect(codes(normalized)).toEqual(['IMPRESSIONS_NO_CLICKS']);
    expect(normalized[0]!.supersedes).toEqual(
      [
        DETECTION_RULE_BY_CODE.SPEND_NO_CONVERSIONS.ruleId,
        DETECTION_RULE_BY_CODE.LOW_CONVERSION_RATE_VS_ACCOUNT.ruleId,
        DETECTION_RULE_BY_CODE.LOW_CTR_VS_ACCOUNT.ruleId,
      ].sort(),
    );
  });

  it('groups an account-scope suppression onto the cause as well', () => {
    const input = [stubFinding('NEGATIVE_VALUES', ['A']), stubFinding('SPEND_CONCENTRATION', ['B'])];
    const normalized = normalizeFindings(input);
    expect(codes(normalized)).toEqual(['NEGATIVE_VALUES']);
    expect(normalized[0]!.supersedes).toEqual([DETECTION_RULE_BY_CODE.SPEND_CONCENTRATION.ruleId]);
  });

  it('leaves a finding with nothing to absorb an empty record, not a missing one', () => {
    const [only] = normalizeFindings([stubFinding('ZERO_IMPRESSIONS', ['A'])]);
    expect(only!.supersedes).toEqual([]);
  });

  it('does not suppress across campaigns the cause does not cover', () => {
    const input = [stubFinding('IMPRESSIONS_NO_CLICKS', ['A']), stubFinding('LOW_CTR_VS_ACCOUNT', ['B'])];
    const normalized = normalizeFindings(input);
    expect(codes(normalized)).toEqual(['IMPRESSIONS_NO_CLICKS', 'LOW_CTR_VS_ACCOUNT']);
    for (const finding of normalized) expect(finding.supersedes).toEqual([]);
  });

  it('is idempotent on a hand-built chain — spec §11.F', () => {
    const input = [
      stubFinding('IMPRESSIONS_NO_CLICKS', ['A']),
      stubFinding('SPEND_NO_CONVERSIONS', ['A']),
      stubFinding('LOW_CONVERSION_RATE_VS_ACCOUNT', ['A']),
    ];
    const once = normalizeFindings(input);
    const twice = normalizeFindings(once);
    expect(twice).toEqual(once);
    // And the grouping is not quietly erased by the second pass, which is the
    // failure mode a shallow idempotence check would miss.
    expect(twice[0]!.supersedes.length).toBe(2);
    expect(normalizeFindings(twice)).toEqual(once);
  });

  it.each(PARITY_FIXTURES.map((fixture) => [fixture.label, fixture] as const))(
    'is idempotent on real detector output — %s fixture',
    (_label, fixture) => {
      const findings = detect(platformCsv('google_ads', fixture.columns, fixture.rows));
      expect(findings.length).toBeGreaterThan(0);
      expect(normalizeFindings(findings)).toEqual(findings);
      expect(normalizeFindings(normalizeFindings(findings))).toEqual(findings);
    },
  );

  it('refines applySuppressions rather than disagreeing with it', () => {
    /**
     * Two entry points, one suppression decision. They no longer return the
     * same list — normalization also groups — but the relationship between
     * them is exact and worth pinning: every finding suppression drops,
     * normalization drops too, and every finding normalization keeps is one
     * suppression kept. The difference is only ever findings moved underneath
     * a lead, never a finding suppression would have kept and normalization
     * invented a reason to lose.
     */
    let grouped = 0;
    for (const fixture of PARITY_FIXTURES) {
      for (const platform of PLATFORMS) {
        const text = platformCsv(platform, fixture.columns, fixture.rows);
        const raw = DETECTION_CODES.flatMap((code) => fire(code, text, { platform }));
        const suppressed = applySuppressions(raw);
        const normalized = normalizeFindings(raw);
        for (const finding of normalized) {
          expect(suppressed.some((other) => other.ruleId === finding.ruleId)).toBe(true);
        }
        // Nothing vanishes: a finding suppression kept is either in the output
        // or accounted for on something that is.
        const accountedFor = new Set(
          normalized.flatMap((finding) => [
            finding.ruleId,
            ...finding.supersedes,
            ...finding.supportingSignals.map((signal) => signal.ruleId),
          ]),
        );
        for (const finding of suppressed) expect(accountedFor.has(finding.ruleId)).toBe(true);
        grouped += suppressed.length - normalized.length;
      }
    }
    // A positive control: without it this test would pass on a build where
    // grouping never fires at all.
    expect(grouped).toBeGreaterThan(0);
  });

  it('leaves applySuppressions returning the findings it was given, untouched', () => {
    const input = [stubFinding('ZERO_IMPRESSIONS', ['A'])];
    const survivors = applySuppressions(input);
    expect(survivors[0]).toBe(input[0]);
    expect('supersedes' in survivors[0]!).toBe(false);
  });

  it('runs inside detectFindings, so a report is already normalized', () => {
    const findings = detect(
      csv(
        'Campaign,Impressions,Clicks,Cost,Conversions',
        'Silent,60000,0,500,0',
        'Healthy,60000,3000,600,60',
      ),
    );
    const silent = findings.find((finding) => finding.code === 'IMPRESSIONS_NO_CLICKS');
    expect(silent).toBeDefined();
    expect(codes(findings)).not.toContain('SPEND_NO_CONVERSIONS');
    expect(silent!.supersedes).toContain(DETECTION_RULE_BY_CODE.SPEND_NO_CONVERSIONS.ruleId);
  });
});

/* ================================================================ *
 * Root-cause grouping — one problem, one heading, no lost numbers
 * ================================================================ */

/**
 * One campaign firing a low conversion rate, a high cost per conversion and a
 * high cost per click — the three findings that read as one problem — beside a
 * low click-through rate that is a different problem and must stay one.
 */
const THREE_FACETS_AND_AN_ENGAGEMENT_PROBLEM = csv(
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Weak,60000,300,3000,1,100',
  'Steady,60000,3000,600,60,6000',
);

function signalFor(finding: Finding, code: string): SupportingSignal | undefined {
  return (finding.supportingSignals ?? []).find((signal) => signal.code === code);
}

describe('root-cause grouping', () => {
  it('publishes the grouping table, including what it refuses to group', () => {
    expect(DETECTION_FINDING_GROUPS.length).toBeGreaterThan(0);
    for (const group of DETECTION_FINDING_GROUPS) {
      expect(group.categories.length).toBeGreaterThan(0);
      for (const category of group.categories) expect(FINDING_CATEGORIES).toContain(category);
      for (const code of group.leads) expect(DETECTION_CODES).toContain(code);
      expect(group.reason.length).toBeGreaterThan(40);
      // The exclusions are the point of the table being data: a category left
      // out silently is indistinguishable from one nobody thought about.
      for (const exclusion of group.excludes) {
        expect(FINDING_CATEGORIES).toContain(exclusion.category);
        expect(group.categories).not.toContain(exclusion.category);
        expect(exclusion.because.length).toBeGreaterThan(40);
      }
      // Every category is either in the group or explicitly out of it.
      const accounted = new Set([...group.categories, ...group.excludes.map((e) => e.category)]);
      expect([...accounted].sort()).toEqual([...FINDING_CATEGORIES].sort());
    }
  });

  it('gathers the three facets of a conversion-efficiency problem under one primary', () => {
    const findings = detect(EXACT_ARITHMETIC_NO_BENCHMARK);
    const onCampaign = findings.filter((f) => f.affectedCampaigns.includes('Search - Food Delivery'));
    // Three rules fired; one finding is reported.
    expect(codes(onCampaign)).toEqual(['LOW_CONVERSION_RATE_VS_ACCOUNT']);

    const primary = onCampaign[0]!;
    expect(primary.role).toBe('primary');
    expect((primary.supportingSignals ?? []).map((signal) => signal.code).sort()).toEqual([
      'HIGH_CPA_VS_ACCOUNT',
      'HIGH_CPC_VS_ACCOUNT',
    ]);
  });

  it('keeps the absorbed numbers, not just the absorbed ids', () => {
    const primary = detect(EXACT_ARITHMETIC_NO_BENCHMARK).find(
      (f) => f.code === 'LOW_CONVERSION_RATE_VS_ACCOUNT',
    )!;

    const cpa = signalFor(primary, 'HIGH_CPA_VS_ACCOUNT')!;
    expect(cpa.metric).toBe('cpa');
    expect(cpa.observedValue).toBeCloseTo(40000 / 9, 6);
    expect(cpa.comparisonValue).toBeCloseTo(41000 / 179, 6);
    expect(cpa.comparisonBasis).toBe('rest of account (weighted)');
    expect(cpa.ruleId).toBe(DETECTION_RULE_BY_CODE.HIGH_CPA_VS_ACCOUNT.ruleId);
    expect(cpa.summary.length).toBeGreaterThan(0);

    const cpc = signalFor(primary, 'HIGH_CPC_VS_ACCOUNT')!;
    expect(cpc.observedValue).toBeCloseTo(40000 / 1100, 6);
    expect(cpc.comparisonValue).toBeCloseTo(41000 / 3240, 6);

    // The evidence rows survive verbatim — the figures a reader would check.
    const labels = cpa.evidence.map((item) => item.label);
    expect(labels).toContain('Campaign cost per conversion');
    expect(cpa.evidence.length).toBeGreaterThan(2);

    // And the id record still agrees with the signals, so the two accounts of
    // what happened cannot drift apart.
    expect([...(primary.supersedes ?? [])].sort()).toEqual(
      (primary.supportingSignals ?? []).map((signal) => signal.ruleId).sort(),
    );
  });

  it('keeps a low click-through rate OUT of a conversion-efficiency grouping on the same campaign', () => {
    /**
     * The explicit instruction, and the one a naive "same campaign, group it"
     * rule gets wrong. Not enough people click the ad is a different problem
     * from what happens to the ones who do, and folding the first into the
     * second points a reader at the landing page for an ad nobody clicked.
     */
    const findings = detect(THREE_FACETS_AND_AN_ENGAGEMENT_PROBLEM);
    const onWeak = findings.filter((f) => f.affectedCampaigns.includes('Weak'));

    const ctr = onWeak.find((f) => f.code === 'LOW_CTR_VS_ACCOUNT');
    expect(ctr, 'the engagement finding must survive on its own').toBeDefined();
    expect(ctr!.role).toBe('secondary');
    expect(ctr!.supportingSignals).toEqual([]);
    expect(ctr!.category).toBe('engagement_traffic');

    const efficiency = onWeak.find((f) => f.code === 'LOW_CONVERSION_RATE_VS_ACCOUNT')!;
    expect(efficiency.role).toBe('primary');
    expect((efficiency.supportingSignals ?? []).map((signal) => signal.code)).not.toContain(
      'LOW_CTR_VS_ACCOUNT',
    );
    expect(efficiency.supersedes).not.toContain(DETECTION_RULE_BY_CODE.LOW_CTR_VS_ACCOUNT.ruleId);

    // Spend concentration is an exposure statement and stays its own finding
    // too — it survives this campaign's conversion rate being fixed.
    expect(codes(onWeak).sort()).toEqual(
      ['LOW_CONVERSION_RATE_VS_ACCOUNT', 'LOW_CTR_VS_ACCOUNT', 'SPEND_CONCENTRATION'].sort(),
    );
  });

  it('never groups across campaigns', () => {
    const findings = detect(
      csv(
        'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
        'Alpha,60000,3000,9000,10,500',
        'Beta,60000,3000,9000,10,500',
        'Healthy,60000,3000,600,200,20000',
      ),
    );
    const alpha = findings.filter((f) => f.affectedCampaigns.includes('Alpha'));
    const beta = findings.filter((f) => f.affectedCampaigns.includes('Beta'));
    expect(codes(alpha)).toEqual(['LOW_CONVERSION_RATE_VS_ACCOUNT']);
    expect(codes(beta)).toEqual(['LOW_CONVERSION_RATE_VS_ACCOUNT']);

    // Two campaigns with the same problem are two problems, each with its own
    // supporting numbers and neither carrying the other's.
    for (const primary of [alpha[0]!, beta[0]!]) {
      expect(primary.role).toBe('primary');
      expect((primary.supportingSignals ?? []).map((signal) => signal.code)).toEqual([
        'HIGH_CPA_VS_ACCOUNT',
      ]);
      expect(primary.supportingSignals![0]!.observedValue).toBeCloseTo(9000 / 10, 6);
      expect(primary.supportingSignals![0]!.summary).toContain(primary.affectedCampaigns[0]!);
    }
  });

  it('never groups across campaigns, on a hand-built pair', () => {
    const input = [
      stubFinding('LOW_CONVERSION_RATE_VS_ACCOUNT', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
      stubFinding('HIGH_CPA_VS_ACCOUNT', ['B'], { comparisonBasis: REST_OF_ACCOUNT }),
    ];
    const normalized = normalizeFindings(input);
    expect(codes(normalized)).toEqual(['LOW_CONVERSION_RATE_VS_ACCOUNT', 'HIGH_CPA_VS_ACCOUNT']);
    for (const finding of normalized) {
      expect(finding.role).toBe('secondary');
      expect(finding.supportingSignals).toEqual([]);
    }
  });

  it('refuses to merge findings measured against different things', () => {
    // Same campaign, same theme, incompatible references. Two figures compared
    // with two different baselines are not two views of one measurement.
    const input = [
      stubFinding('LOW_CONVERSION_RATE_VS_ACCOUNT', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
      stubFinding('HIGH_CPA_VS_ACCOUNT', ['A'], { comparisonBasis: 'last period for the same campaign' }),
    ];
    expect(codes(normalizeFindings(input))).toEqual([
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
      'HIGH_CPA_VS_ACCOUNT',
    ]);
  });

  it('refuses to merge a finding that compared against nothing', () => {
    const input = [
      stubFinding('LOW_CONVERSION_RATE_VS_ACCOUNT', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
      stubFinding('HIGH_CPA_VS_ACCOUNT', ['A'], { comparisonBasis: null }),
    ];
    expect(codes(normalizeFindings(input))).toEqual([
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
      'HIGH_CPA_VS_ACCOUNT',
    ]);
  });

  it('never groups a finding that names more than one campaign', () => {
    // An account-scope finding has no single subject to be a facet of.
    const input = [
      stubFinding('LOW_CONVERSION_RATE_VS_ACCOUNT', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
      stubFinding('HIGH_CPA_VS_ACCOUNT', ['A', 'B'], { comparisonBasis: REST_OF_ACCOUNT }),
    ];
    expect(codes(normalizeFindings(input))).toEqual([
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
      'HIGH_CPA_VS_ACCOUNT',
    ]);
  });

  it('lets the loudest true finding lead, and settles a tie by the declared order', () => {
    // SPEND_NO_CONVERSIONS is high severity and leads whatever order the rules
    // ran in; conversion rate leads cost per conversion on a tie because cost
    // per conversion is cost per click divided by it.
    const bySeverity = normalizeFindings([
      stubFinding('HIGH_CPC_VS_ACCOUNT', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
      stubFinding('SPEND_NO_CONVERSIONS', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
    ]);
    expect(codes(bySeverity)).toEqual(['SPEND_NO_CONVERSIONS']);

    const byDeclaredOrder = normalizeFindings([
      stubFinding('HIGH_CPA_VS_ACCOUNT', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
      stubFinding('LOW_CONVERSION_RATE_VS_ACCOUNT', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
    ]);
    expect(codes(byDeclaredOrder)).toEqual(['LOW_CONVERSION_RATE_VS_ACCOUNT']);
    // Reversing the input does not change who leads.
    expect(
      codes(
        normalizeFindings([
          stubFinding('LOW_CONVERSION_RATE_VS_ACCOUNT', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
          stubFinding('HIGH_CPA_VS_ACCOUNT', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
        ]),
      ),
    ).toEqual(['LOW_CONVERSION_RATE_VS_ACCOUNT']);
  });

  it('keeps a suppressed symptom’s evidence instead of discarding it', () => {
    /**
     * The other half of "no loss of supporting metric evidence". Suppression
     * used to keep the id and throw the numbers away, so a reader who wondered
     * what the dropped finding had measured had no way to find out.
     */
    const findings = detect(
      csv(
        'Campaign,Impressions,Clicks,Cost,Conversions',
        'Silent,60000,0,500,0',
        'Healthy,60000,3000,600,60',
      ),
    );
    const silent = findings.find((f) => f.code === 'IMPRESSIONS_NO_CLICKS')!;
    expect(silent.role).toBe('primary');

    const ctr = signalFor(silent, 'LOW_CTR_VS_ACCOUNT')!;
    expect(ctr).toBeDefined();
    expect(ctr.metric).toBe('ctr');
    expect(ctr.observedValue).toBe(0);
    expect(ctr.comparisonValue).toBeCloseTo((3000 / 60000) * 100, 6);
    expect(ctr.evidence.find((item) => item.label === 'Campaign CTR')?.value).toBe('0.00%');

    const spend = signalFor(silent, 'SPEND_NO_CONVERSIONS')!;
    expect(spend.observedValue).toBe(0);
    expect(spend.evidence.some((item) => item.label === 'Cost')).toBe(true);

    // And the two records agree.
    expect([...silent.supersedes!].sort()).toEqual(
      silent.supportingSignals!.map((signal) => signal.ruleId).sort(),
    );
  });

  it('marks an independent finding secondary and one that speaks for others primary', () => {
    const findings = detect(THREE_FACETS_AND_AN_ENGAGEMENT_PROBLEM);
    for (const finding of findings) {
      expect(['primary', 'secondary']).toContain(finding.role);
      const absorbed = (finding.supersedes ?? []).length + (finding.supportingSignals ?? []).length;
      expect(finding.role, finding.code).toBe(absorbed > 0 ? 'primary' : 'secondary');
    }
    expect(findings.some((f) => f.role === 'primary')).toBe(true);
    expect(findings.some((f) => f.role === 'secondary')).toBe(true);
  });

  it('reaches a fixed point in one pass and stays there', () => {
    for (const text of [EXACT_ARITHMETIC_NO_BENCHMARK, THREE_FACETS_AND_AN_ENGAGEMENT_PROBLEM]) {
      const once = detect(text);
      expect(once.length).toBeGreaterThan(0);
      const twice = normalizeFindings(once);
      expect(twice).toEqual(once);
      expect(normalizeFindings(twice)).toEqual(once);
      // The second pass has nothing left to absorb, which is exactly when a
      // recomputed record would come back empty.
      const primary = twice.find((f) => f.role === 'primary')!;
      expect(primary.supportingSignals.length).toBeGreaterThan(0);
      expect(primary.supersedes.length).toBe(primary.supportingSignals.length);
    }
  });

  it('is idempotent on a hand-built group, grouping and suppression together', () => {
    const input = [
      stubFinding('SPEND_NO_CONVERSIONS', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
      stubFinding('LOW_CONVERSION_RATE_VS_ACCOUNT', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
      stubFinding('HIGH_CPC_VS_ACCOUNT', ['A'], { comparisonBasis: REST_OF_ACCOUNT }),
    ];
    const once = normalizeFindings(input);
    expect(codes(once)).toEqual(['SPEND_NO_CONVERSIONS']);
    // The conversion rate was SUPPRESSED by the zero and the cost per click
    // was GROUPED under it. Both are accounted for, by both records.
    expect(once[0]!.supersedes).toEqual(
      [
        DETECTION_RULE_BY_CODE.LOW_CONVERSION_RATE_VS_ACCOUNT.ruleId,
        DETECTION_RULE_BY_CODE.HIGH_CPC_VS_ACCOUNT.ruleId,
      ].sort(),
    );
    expect(once[0]!.supportingSignals.map((signal) => signal.code).sort()).toEqual([
      'HIGH_CPC_VS_ACCOUNT',
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
    ]);
    expect(normalizeFindings(once)).toEqual(once);
    expect(normalizeFindings(normalizeFindings(once))).toEqual(once);
  });
});
