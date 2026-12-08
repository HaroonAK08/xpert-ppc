import { describe, expect, it } from 'vitest';
import { INDUSTRY_DEFINITIONS, PLATFORMS } from '../src/config';
import {
  CONFIDENCE_LEVELS,
  THRESHOLD_KINDS,
  type Confidence,
  type Finding,
  type Platform,
  type Recommendation,
  type Severity,
  type ThresholdKind,
} from '../src/contracts/audit';
import { DETECTION_RECOMMENDATION_CODES } from '../src/engines/detection';
import {
  BUSINESS_MODELS,
  FINDING_TO_RECOMMENDATION,
  FOREIGN_METRIC_NAMES,
  FOREIGN_PLATFORM_TERMS,
  INDUSTRY_BUSINESS_MODEL,
  RECOMMENDATION_LIBRARY,
  buildRecommendations,
  businessModelFor,
  classifiableIndustryIds,
  clearVocabularyViolations,
  getVocabularyMode,
  isKnownFindingCode,
  recentVocabularyViolations,
  recommendationConfidence,
  resolvePlatformText,
  setVocabularyMode,
  type BusinessModel,
  type RecommendationContext,
} from '../src/engines/recommendations';

const GOOGLE: RecommendationContext = { platform: 'google_ads', currency: 'USD', reportingPeriod: 'Last 30 days' };
const META: RecommendationContext = { platform: 'meta_ads', currency: 'USD', reportingPeriod: 'Last 30 days' };

/**
 * The fixture carries limitations because the production path copies them
 * into the recommendation verbatim. It used to carry `limitations: []`, which
 * meant the pass-through branch — the one that leaked "Quality Score" into
 * Meta reports — was never executed by any test in this file.
 *
 * These two are platform-neutral, which is what a correct detection engine
 * emits. The platform-specific ones live in GOOGLE_LEAK / META_LEAK below and
 * are injected deliberately.
 */
const NEUTRAL_LIMITATIONS = [
  'The export does not say what the rows were segmented by, so a repeated campaign name cannot be told apart from a genuine duplicate.',
  'Figures recorded after the end of the reporting period are not in this file.',
];

/** Real strings the detection engine has emitted, Google vocabulary and all. */
const GOOGLE_LEAK = [
  'Campaign-level CSV cannot show which keywords, ads or search terms drove this. Ad relevance and Quality Score are not visible in this export.',
  'Campaign types are not comparable like for like: Display, Video and Performance Max CTRs are structurally different from Search, and the export may not state the type.',
  'Auction competition, keyword intent and campaign type all move cost per click and none of them are in this export.',
  'A campaign-level export cannot show keywords, search terms, ad creatives, audiences, devices or time of day, so the cause cannot be identified from this file alone.',
  'The repeated rows may be a report segmented by day, device, network or ad group rather than genuine duplicates.',
];

/** The mirror image: Meta vocabulary that must not reach a Google report. */
const META_LEAK = [
  'Placement and creative breakdowns are not present in this export, so the pixel cannot be checked from here.',
  'Frequency and ad set delivery are not in this file.',
];

function finding(code: string, overrides: Partial<Finding> = {}): Finding {
  return {
    code,
    title: `Finding ${code}`,
    severity: 'medium',
    explanation: 'Detected from the uploaded file.',
    affectedCampaigns: ['Brand - Search'],
    evidence: [{ label: 'Cost', value: '420.00' }],
    relatedRecommendations: [],
    limitations: [...NEUTRAL_LIMITATIONS],
    ...overrides,
  };
}

/**
 * Written out by hand rather than derived from the library: the point is to
 * assert the contract with the detection agent, not to restate the data file.
 */
const EXPECTED_MAPPING: Array<[string, string]> = [
  ['SPEND_NO_CONVERSIONS', 'REC_REVIEW_NON_CONVERTING_SPEND'],
  ['SPEND_CONCENTRATION', 'REC_REVIEW_SPEND_CONCENTRATION'],
  ['LOW_CTR_VS_ACCOUNT', 'REC_INVESTIGATE_LOW_CTR'],
  ['HIGH_CPA_VS_ACCOUNT', 'REC_INVESTIGATE_HIGH_CPA'],
  ['HIGH_CPC_VS_ACCOUNT', 'REC_INVESTIGATE_HIGH_CPC'],
  ['LOW_CONVERSION_RATE_VS_ACCOUNT', 'REC_INVESTIGATE_LOW_CONVERSION_RATE'],
  ['CLICKS_NO_IMPRESSIONS', 'REC_VERIFY_CLICKS_WITHOUT_IMPRESSIONS'],
  ['IMPRESSIONS_NO_CLICKS', 'REC_REVIEW_IMPRESSIONS_WITHOUT_CLICKS'],
  ['ZERO_IMPRESSIONS', 'REC_REVIEW_NON_SERVING_CAMPAIGNS'],
  ['MISSING_CONVERSION_TRACKING', 'REC_ESTABLISH_CONVERSION_TRACKING'],
  ['MISSING_CONVERSION_VALUE', 'REC_ADD_CONVERSION_VALUES'],
  ['DUPLICATE_CAMPAIGN_ROWS', 'REC_RESOLVE_DUPLICATE_ROWS'],
  ['INVALID_NUMERIC_VALUES', 'REC_RE_EXPORT_CLEAN_REPORT'],
  ['NEGATIVE_VALUES', 'REC_VERIFY_NEGATIVE_VALUES'],
];

const ALL_FINDING_CODES = EXPECTED_MAPPING.map(([code]) => code);

/**
 * Every field a reader sees. The blocklist tests must cover all of it, and
 * `requiredNextData` is in here for the same reason the limitations are: it
 * names reports and columns, which is precisely where the wrong platform's
 * vocabulary does the most damage.
 */
function textOf(recommendation: Recommendation): string {
  return [
    recommendation.title,
    recommendation.problem,
    recommendation.expectedOutcome,
    ...recommendation.suggestedActions,
    ...recommendation.limitations,
    ...(recommendation.requiredNextData ?? []),
  ].join('\n');
}

/** Field by field, labelled, so a failure names where the text came from. */
function fieldsOf(recommendation: Recommendation): Array<[string, string]> {
  return [
    ['title', recommendation.title],
    ['problem', recommendation.problem],
    ['expectedOutcome', recommendation.expectedOutcome],
    ...recommendation.suggestedActions.map((action, index): [string, string] => [`action[${index}]`, action]),
    ...recommendation.limitations.map((item, index): [string, string] => [`limitation[${index}]`, item]),
    ...(recommendation.requiredNextData ?? []).map((item, index): [string, string] => [
      `requiredNextData[${index}]`,
      item,
    ]),
  ];
}

function everyRecommendationFor(
  platform: Platform,
  context: Partial<RecommendationContext> = {},
): Recommendation[] {
  return buildRecommendations(
    ALL_FINDING_CODES.map((code) => finding(code)),
    { platform, ...context },
  );
}

/** Runs `body` with the guard in `mode`, restoring whatever was set before. */
function withVocabularyMode(mode: 'throw' | 'drop', body: () => void): void {
  const previous = setVocabularyMode(mode);
  try {
    body();
  } finally {
    setVocabularyMode(previous);
  }
}

/* ---------------------------------------------------------------- */

describe('finding code mapping', () => {
  it.each(EXPECTED_MAPPING)('maps %s to %s on both platforms', (findingCode, recommendationCode) => {
    for (const context of [GOOGLE, META]) {
      const result = buildRecommendations([finding(findingCode)], context);
      expect(result).toHaveLength(1);
      expect(result[0].code).toBe(recommendationCode);
    }
  });

  it('covers every finding code the detection engine emits, and nothing extra', () => {
    expect(Object.keys(RECOMMENDATION_LIBRARY).sort()).toEqual([...ALL_FINDING_CODES].sort());
    for (const code of ALL_FINDING_CODES) expect(isKnownFindingCode(code)).toBe(true);
  });

  it('emits one recommendation per finding code when all fire at once', () => {
    const result = everyRecommendationFor('google_ads');
    expect(result).toHaveLength(EXPECTED_MAPPING.length);
    expect(new Set(result.map((item) => item.code)).size).toBe(EXPECTED_MAPPING.length);
  });

  it('exposes FINDING_TO_RECOMMENDATION as the library, derived not duplicated', () => {
    expect(FINDING_TO_RECOMMENDATION).toEqual(Object.fromEntries(EXPECTED_MAPPING));
    for (const [findingCode, definition] of Object.entries(RECOMMENDATION_LIBRARY)) {
      expect(FINDING_TO_RECOMMENDATION[findingCode]).toBe(definition.code);
    }
  });
});

/* ---------------------------------------------------------------- *
 * Drift guard against the detection engine
 * ---------------------------------------------------------------- */

describe('detection drift guard', () => {
  const detectionCodes = Object.keys(DETECTION_RECOMMENDATION_CODES);
  const promisedCodes = Object.values(DETECTION_RECOMMENDATION_CODES).flat();
  const libraryCodes = Object.values(RECOMMENDATION_LIBRARY).map((definition) => definition.code);

  it('every detection code resolves to a recommendation definition', () => {
    for (const code of detectionCodes) {
      expect(isKnownFindingCode(code), `detection emits ${code} with no recommendation`).toBe(true);
    }
  });

  it('every recommendation code detection promises actually exists here', () => {
    for (const code of promisedCodes) {
      expect(libraryCodes, `detection promises ${code}`).toContain(code);
    }
  });

  it('every recommendation in this library is reachable from a detection code', () => {
    for (const code of libraryCodes) {
      expect(promisedCodes, `${code} can never be produced`).toContain(code);
    }
  });

  it('agrees with detection finding-for-finding', () => {
    for (const [findingCode, recommendationCodes] of Object.entries(DETECTION_RECOMMENDATION_CODES)) {
      expect(recommendationCodes, findingCode).toContain(FINDING_TO_RECOMMENDATION[findingCode]);
    }
  });
});

describe('unknown and malformed input', () => {
  it('ignores an unknown finding code without throwing', () => {
    expect(() => buildRecommendations([finding('SOME_FUTURE_CODE')], GOOGLE)).not.toThrow();
    expect(buildRecommendations([finding('SOME_FUTURE_CODE')], GOOGLE)).toEqual([]);
  });

  it('keeps the known findings when an unknown one is mixed in', () => {
    const result = buildRecommendations(
      [finding('SOME_FUTURE_CODE'), finding('ZERO_IMPRESSIONS'), finding('ANOTHER_UNKNOWN')],
      GOOGLE,
    );
    expect(result.map((item) => item.code)).toEqual(['REC_REVIEW_NON_SERVING_CAMPAIGNS']);
  });

  it('returns nothing for an empty findings list', () => {
    expect(buildRecommendations([], GOOGLE)).toEqual([]);
    expect(buildRecommendations([], META)).toEqual([]);
  });

  it('survives a finding with no evidence, no campaigns and no limitations', () => {
    const bare = finding('ZERO_IMPRESSIONS', { affectedCampaigns: [], evidence: [], limitations: [] });
    const result = buildRecommendations([bare], GOOGLE);
    expect(result).toHaveLength(1);
    expect(result[0].limitations.length).toBeGreaterThan(0);
  });

  // An unknown platform is a caller error, not user data. Returning [] made it
  // look like an account with nothing wrong, which is the one answer this
  // product must never give by accident.
  it('throws on an unrecognised platform rather than returning an empty list', () => {
    const bad = { platform: 'tiktok_ads' } as unknown as RecommendationContext;
    expect(() => buildRecommendations([finding('ZERO_IMPRESSIONS')], bad)).toThrow(/unknown platform/i);
    expect(() => buildRecommendations([], bad)).toThrow(/unknown platform/i);
    expect(() => buildRecommendations([finding('ZERO_IMPRESSIONS')], undefined as never)).toThrow(/unknown platform/i);
  });

  it('names the offending platform so the caller can find it', () => {
    const bad = { platform: 'linkedin' } as unknown as RecommendationContext;
    expect(() => buildRecommendations([finding('ZERO_IMPRESSIONS')], bad)).toThrow(/linkedin/);
  });

  it('accepts every platform the registry defines', () => {
    for (const platform of PLATFORMS) {
      expect(() => buildRecommendations([finding('ZERO_IMPRESSIONS')], { platform })).not.toThrow();
    }
  });
});

describe('deduplication', () => {
  it('turns three LOW_CTR findings into one recommendation naming all three campaigns', () => {
    const campaigns = ['Brand - Search', 'Generic - Search', 'Competitor - Search'];
    const findings = campaigns.map((name, index) =>
      finding('LOW_CTR_VS_ACCOUNT', {
        affectedCampaigns: [name],
        evidence: [{ label: 'CTR', value: `${index + 1}.00%` }],
      }),
    );

    const result = buildRecommendations(findings, GOOGLE);
    expect(result).toHaveLength(1);

    const [recommendation] = result;
    for (const name of campaigns) expect(recommendation.problem).toContain(name);
    expect(recommendation.relatedFindings).toEqual(['LOW_CTR_VS_ACCOUNT']);

    // Each campaign's own numbers survive the merge, labelled so they can be told apart.
    for (const name of campaigns) {
      expect(recommendation.evidence.some((item) => item.label.startsWith(name))).toBe(true);
    }
    expect(recommendation.evidence.some((item) => item.value === '1.00%')).toBe(true);
    expect(recommendation.evidence.some((item) => item.value === '3.00%')).toBe(true);
  });

  it('does not merge different finding codes into one recommendation', () => {
    const result = buildRecommendations(
      [finding('LOW_CTR_VS_ACCOUNT'), finding('HIGH_CPC_VS_ACCOUNT')],
      GOOGLE,
    );
    expect(result).toHaveLength(2);
  });

  it('lists a large campaign set without printing every name', () => {
    const findings = Array.from({ length: 20 }, (_, index) =>
      finding('ZERO_IMPRESSIONS', { affectedCampaigns: [`Campaign ${index}`] }),
    );
    const [recommendation] = buildRecommendations(findings, GOOGLE);
    expect(recommendation.problem).toContain('Campaign 0');
    expect(recommendation.problem).toMatch(/and 12 more/);
    expect(recommendation.evidence[0].label).toBe('Campaigns affected (20)');
  });

  it('honours maxNamedCampaigns as an override', () => {
    const findings = Array.from({ length: 20 }, (_, index) =>
      finding('ZERO_IMPRESSIONS', { affectedCampaigns: [`Campaign ${index}`] }),
    );
    const [recommendation] = buildRecommendations(findings, { ...GOOGLE, maxNamedCampaigns: 2 });
    expect(recommendation.problem).toMatch(/and 18 more/);
    expect(recommendation.problem).toContain('Campaign 1');
    expect(recommendation.problem).not.toContain('Campaign 2,');
    expect(recommendation.evidence[0].value).toMatch(/^Campaign 0, Campaign 1, and 18 more$/);
  });

  it('names every campaign when the set is at the limit exactly', () => {
    const findings = Array.from({ length: 3 }, (_, index) =>
      finding('ZERO_IMPRESSIONS', { affectedCampaigns: [`Campaign ${index}`] }),
    );
    const [recommendation] = buildRecommendations(findings, { ...GOOGLE, maxNamedCampaigns: 3 });
    expect(recommendation.problem).not.toMatch(/more\./);
    expect(recommendation.evidence[0].value).toBe('Campaign 0, Campaign 1, Campaign 2');
  });
});

describe('priority and ordering', () => {
  const RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

  it('derives priority from the finding severity', () => {
    const cases: Array<[Severity, string]> = [
      ['high', 'high'],
      ['medium', 'medium'],
      ['low', 'low'],
      ['info', 'low'],
    ];
    for (const [severity, priority] of cases) {
      const [recommendation] = buildRecommendations([finding('SPEND_CONCENTRATION', { severity })], GOOGLE);
      expect(recommendation.priority).toBe(priority);
    }
  });

  it('keeps MISSING_CONVERSION_TRACKING high even when filed as an info-level data gap', () => {
    const [recommendation] = buildRecommendations(
      [finding('MISSING_CONVERSION_TRACKING', { severity: 'info' })],
      GOOGLE,
    );
    expect(recommendation.priority).toBe('high');
  });

  it('raises a data-integrity recommendation to its floor but never lowers a high severity', () => {
    const [raised] = buildRecommendations([finding('DUPLICATE_CAMPAIGN_ROWS', { severity: 'low' })], GOOGLE);
    expect(raised.priority).toBe('medium');

    const [kept] = buildRecommendations([finding('DUPLICATE_CAMPAIGN_ROWS', { severity: 'high' })], GOOGLE);
    expect(kept.priority).toBe('high');
  });

  it('orders high before medium before low', () => {
    const result = buildRecommendations(
      [
        finding('MISSING_CONVERSION_VALUE', { severity: 'low' }),
        finding('SPEND_CONCENTRATION', { severity: 'medium' }),
        finding('SPEND_NO_CONVERSIONS', { severity: 'high' }),
      ],
      GOOGLE,
    );
    expect(result.map((item) => item.priority)).toEqual(['high', 'medium', 'low']);
    expect(result[0].code).toBe('REC_REVIEW_NON_CONVERTING_SPEND');
  });

  it('never returns a recommendation out of priority order, whatever the input order', () => {
    const result = everyRecommendationFor('meta_ads');
    const ranks = result.map((item) => RANK[item.priority]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('sorts on the campaign money at stake, not the repeated account total', () => {
    // These are the labels the detection engine actually emits.
    const result = buildRecommendations(
      [
        finding('SPEND_CONCENTRATION', {
          severity: 'medium',
          evidence: [
            { label: 'Account cost', value: '$80,000.00' },
            { label: 'Campaign cost', value: '$120.00' },
            { label: 'Share of spend', value: '62%' },
          ],
        }),
        finding('HIGH_CPC_VS_ACCOUNT', {
          severity: 'medium',
          evidence: [
            { label: 'Account cost', value: '$80,000.00' },
            { label: 'Campaign cost', value: '$7,500.00' },
            { label: 'Campaign cost per click', value: '$9.10' },
          ],
        }),
      ],
      GOOGLE,
    );
    expect(result[0].code).toBe('REC_INVESTIGATE_HIGH_CPC');
  });

  it('puts the larger money at stake first within the same priority', () => {
    const result = buildRecommendations(
      [
        finding('SPEND_CONCENTRATION', { severity: 'medium', evidence: [{ label: 'Cost', value: '$12.00' }] }),
        finding('HIGH_CPC_VS_ACCOUNT', { severity: 'medium', evidence: [{ label: 'Cost', value: '$9,400.00' }] }),
      ],
      GOOGLE,
    );
    expect(result.map((item) => item.priority)).toEqual(['medium', 'medium']);
    expect(result[0].code).toBe('REC_INVESTIGATE_HIGH_CPC');
  });
});

/* ---------------------------------------------------------------- *
 * The sort tiebreak — money is read, never printed
 * ---------------------------------------------------------------- */

describe('money at stake', () => {
  it('weighs a credit by its size, not its sign', () => {
    // A refunded 9,400 is the same sum in play as a charged 9,400.
    const result = buildRecommendations(
      [
        finding('SPEND_CONCENTRATION', { severity: 'medium', evidence: [{ label: 'Cost', value: '$12.00' }] }),
        finding('HIGH_CPC_VS_ACCOUNT', { severity: 'medium', evidence: [{ label: 'Cost', value: '-$9,400.00' }] }),
      ],
      GOOGLE,
    );
    expect(result[0].code).toBe('REC_INVESTIGATE_HIGH_CPC');
  });

  it('ignores evidence that is null, undefined or not a string', () => {
    const broken = [
      null,
      undefined,
      { label: 'Cost', value: 9400 },
      { label: 42, value: '$9,400.00' },
      { label: 'Cost' },
      { label: 'Cost', value: 'not a number' },
      { label: 'Cost', value: '$7.00' },
    ] as unknown as Finding['evidence'];

    const result = buildRecommendations(
      [
        finding('HIGH_CPC_VS_ACCOUNT', { severity: 'medium', evidence: broken }),
        finding('SPEND_CONCENTRATION', { severity: 'medium', evidence: [{ label: 'Cost', value: '$100.00' }] }),
      ],
      GOOGLE,
    );
    // Only the one well-formed money row survived, so concentration sorts first.
    expect(result[0].code).toBe('REC_REVIEW_SPEND_CONCENTRATION');
    const [, cpc] = result;
    expect(cpc.evidence.every((item) => typeof item.label === 'string' && typeof item.value === 'string')).toBe(true);
    expect(cpc.evidence.some((item) => item.value === '$7.00')).toBe(true);
  });

  it('falls back to library order when no money is on either side', () => {
    const result = buildRecommendations(
      [
        finding('NEGATIVE_VALUES', { severity: 'medium', evidence: [{ label: 'Rows', value: '3' }] }),
        finding('SPEND_CONCENTRATION', { severity: 'medium', evidence: [{ label: 'Rows', value: '3' }] }),
      ],
      GOOGLE,
    );
    expect(result.map((item) => item.code)).toEqual([
      'REC_REVIEW_SPEND_CONCENTRATION',
      'REC_VERIFY_NEGATIVE_VALUES',
    ]);
  });

  it('never prints the money it sorted on', () => {
    const [recommendation] = buildRecommendations(
      [finding('SPEND_CONCENTRATION', { evidence: [{ label: 'Cost', value: '$9,400.00' }] })],
      GOOGLE,
    );
    const advice = [recommendation.title, recommendation.problem, recommendation.expectedOutcome].join('\n');
    expect(advice).not.toContain('9,400');
  });
});

describe('evidence and traceability', () => {
  it('carries the finding evidence through to the recommendation', () => {
    const [recommendation] = buildRecommendations(
      [
        finding('SPEND_NO_CONVERSIONS', {
          affectedCampaigns: ['Generic - Search'],
          evidence: [
            { label: 'Cost', value: '$1,240.00' },
            { label: 'Conversions', value: '0' },
          ],
        }),
      ],
      GOOGLE,
    );
    expect(recommendation.evidence).toContainEqual({ label: 'Cost', value: '$1,240.00' });
    expect(recommendation.evidence).toContainEqual({ label: 'Conversions', value: '0' });
    expect(recommendation.relatedFindings).toContain('SPEND_NO_CONVERSIONS');
  });

  it('gives every recommendation at least one evidence row', () => {
    for (const platform of PLATFORMS) {
      for (const recommendation of everyRecommendationFor(platform)) {
        expect(recommendation.evidence.length).toBeGreaterThan(0);
      }
    }
  });

  it('summarises the overflow instead of truncating silently', () => {
    const evidence = Array.from({ length: 10 }, (_, index) => ({
      label: `Metric ${index}`,
      value: String(index),
    }));
    const [recommendation] = buildRecommendations(
      [finding('ZERO_IMPRESSIONS', { affectedCampaigns: [], evidence })],
      { ...GOOGLE, maxEvidenceItems: 4 },
    );
    expect(recommendation.evidence).toHaveLength(5);
    const last = recommendation.evidence[4];
    expect(last.label).toBe('Further evidence');
    expect(last.value).toBe('6 more rows from your file are not listed individually here.');
    // The rows that were kept are the first ones, not a random sample.
    expect(recommendation.evidence.slice(0, 4).map((item) => item.label)).toEqual([
      'Metric 0',
      'Metric 1',
      'Metric 2',
      'Metric 3',
    ]);
  });

  it('adds no overflow row when the evidence fits exactly', () => {
    const evidence = Array.from({ length: 4 }, (_, index) => ({ label: `Metric ${index}`, value: String(index) }));
    const [recommendation] = buildRecommendations(
      [finding('ZERO_IMPRESSIONS', { affectedCampaigns: [], evidence })],
      { ...GOOGLE, maxEvidenceItems: 4 },
    );
    expect(recommendation.evidence).toHaveLength(4);
    expect(recommendation.evidence.some((item) => item.label === 'Further evidence')).toBe(false);
  });

  it('counts the campaign row outside the evidence limit so it is never dropped', () => {
    const evidence = Array.from({ length: 10 }, (_, index) => ({ label: `Metric ${index}`, value: String(index) }));
    const [recommendation] = buildRecommendations(
      [finding('ZERO_IMPRESSIONS', { affectedCampaigns: ['Brand - Search'], evidence })],
      { ...GOOGLE, maxEvidenceItems: 4 },
    );
    expect(recommendation.evidence[0].label).toBe('Campaign affected');
  });
});

describe('limitations', () => {
  it('gives every recommendation a non-empty limitations list on both platforms', () => {
    for (const platform of PLATFORMS) {
      for (const recommendation of everyRecommendationFor(platform)) {
        expect(recommendation.limitations.length, `${recommendation.code} on ${platform}`).toBeGreaterThan(0);
        for (const limitation of recommendation.limitations) {
          expect(limitation.trim()).not.toBe('');
        }
      }
    }
  });

  it('every library definition declares its own limitations', () => {
    for (const [code, definition] of Object.entries(RECOMMENDATION_LIBRARY)) {
      expect(definition.limitations.length, code).toBeGreaterThan(0);
    }
  });

  it("carries the finding's own limitations through without duplicating them", () => {
    const [recommendation] = buildRecommendations(
      [
        finding('LOW_CTR_VS_ACCOUNT', { limitations: ['Only two campaigns had impressions to compare.'] }),
        finding('LOW_CTR_VS_ACCOUNT', {
          affectedCampaigns: ['Generic - Search'],
          limitations: ['Only two campaigns had impressions to compare.'],
        }),
      ],
      GOOGLE,
    );
    const matches = recommendation.limitations.filter((item) => item.startsWith('Only two campaigns'));
    expect(matches).toHaveLength(1);
  });

  it('actually prints what the finding declared', () => {
    const [recommendation] = buildRecommendations([finding('ZERO_IMPRESSIONS')], GOOGLE);
    for (const limitation of NEUTRAL_LIMITATIONS) {
      expect(recommendation.limitations).toContain(limitation);
    }
  });

  it('says so when the export stated no currency', () => {
    const [withCurrency] = buildRecommendations([finding('SPEND_NO_CONVERSIONS')], GOOGLE);
    expect(withCurrency.limitations.join(' ')).not.toMatch(/did not state a currency/i);

    const [withoutCurrency] = buildRecommendations([finding('SPEND_NO_CONVERSIONS')], {
      platform: 'google_ads',
      currency: null,
      reportingPeriod: 'Last 30 days',
    });
    expect(withoutCurrency.limitations.join(' ')).toMatch(/did not state a currency/i);
  });

  it('stays quiet about currency when no money appears in the evidence', () => {
    const [recommendation] = buildRecommendations(
      [finding('ZERO_IMPRESSIONS', { evidence: [{ label: 'Impressions', value: '0' }] })],
      { platform: 'google_ads', currency: null, reportingPeriod: 'Last 30 days' },
    );
    expect(recommendation.limitations.join(' ')).not.toMatch(/did not state a currency/i);
  });

  it('says so when the export stated no reporting period', () => {
    const [stated] = buildRecommendations([finding('ZERO_IMPRESSIONS')], GOOGLE);
    expect(stated.limitations.join(' ')).not.toMatch(/did not state the period/i);

    for (const period of [null, undefined, '']) {
      const [recommendation] = buildRecommendations([finding('ZERO_IMPRESSIONS')], {
        ...GOOGLE,
        reportingPeriod: period,
      });
      expect(recommendation.limitations.join(' '), String(period)).toMatch(/did not state the period/i);
    }
  });
});

/* ---------------------------------------------------------------- *
 * The anti-fabrication guard
 * ---------------------------------------------------------------- */

describe('no numeric predictions (anti-fabrication guard)', () => {
  const PERCENT = /\d+\s*%/;
  const MONEY = /[$£€₨]\s*\d|\b(?:usd|pkr|eur|gbp)\s*\d/i;
  const ANY_DIGIT = /\d/;
  const PROMISE = /\b(?:will|guaranteed?|expect(?:ed)?\s+to)\s+(?:increase|decrease|reduce|lower|improve|boost|double|halve|save|lift|grow|drop)/i;
  const MULTIPLIER = /\b\d+(?:\.\d+)?\s*x\b/i;

  function assertNoPrediction(label: string, text: string): void {
    expect(text, `${label} must not predict a percentage`).not.toMatch(PERCENT);
    expect(text, `${label} must not predict a money amount`).not.toMatch(MONEY);
    expect(text, `${label} must not predict a multiplier`).not.toMatch(MULTIPLIER);
    expect(text, `${label} must not promise a quantified improvement`).not.toMatch(PROMISE);
    // Strictest form: a qualitative outcome has no business carrying a digit.
    expect(text, `${label} must contain no number at all`).not.toMatch(ANY_DIGIT);
  }

  it('contains no numeric prediction anywhere in the library expectedOutcome copy', () => {
    for (const [findingCode, definition] of Object.entries(RECOMMENDATION_LIBRARY)) {
      for (const platform of PLATFORMS) {
        assertNoPrediction(
          `${findingCode} ${platform} expectedOutcome`,
          resolvePlatformText(definition.expectedOutcome, platform),
        );
      }
    }
  });

  it('contains no numeric prediction in any generated expectedOutcome', () => {
    for (const platform of PLATFORMS) {
      for (const recommendation of everyRecommendationFor(platform)) {
        assertNoPrediction(`${recommendation.code} on ${platform}`, recommendation.expectedOutcome);
      }
    }
  });

  it('does not sneak a prediction into the actions or the problem statement', () => {
    for (const platform of PLATFORMS) {
      for (const recommendation of everyRecommendationFor(platform)) {
        const advice = [recommendation.title, ...recommendation.suggestedActions].join('\n');
        expect(advice, `${recommendation.code} actions`).not.toMatch(PERCENT);
        expect(advice, `${recommendation.code} actions`).not.toMatch(MULTIPLIER);
        expect(advice, `${recommendation.code} actions`).not.toMatch(PROMISE);
      }
    }
  });

  // The industry pass is where fabricated thresholds would be most tempting:
  // "restaurants convert at X%". The copy is business-model shaped and carries
  // no figure for any industry.
  it('invents no industry-specific figure for any business model', () => {
    for (const platform of PLATFORMS) {
      for (const industry of [...Object.keys(INDUSTRY_BUSINESS_MODEL), null, 'not-an-industry']) {
        for (const recommendation of everyRecommendationFor(platform, { industry })) {
          const advice = [recommendation.title, ...recommendation.suggestedActions].join('\n');
          assertNoPrediction(`${recommendation.code} ${platform} ${industry} advice`, advice);
          expect(recommendation.limitations.join('\n'), `${recommendation.code} ${industry}`).not.toMatch(PERCENT);
          expect(recommendation.limitations.join('\n'), `${recommendation.code} ${industry}`).not.toMatch(MONEY);
          expect(recommendation.limitations.join('\n'), `${recommendation.code} ${industry}`).not.toMatch(PROMISE);
        }
      }
    }
  });

  it('does not assert a root cause the CSV cannot establish', () => {
    const ROOT_CAUSE = /\b(?:because your|the reason is|this is caused by|your ad copy is weak|is clearly due to)\b/i;
    for (const platform of PLATFORMS) {
      for (const recommendation of everyRecommendationFor(platform)) {
        expect(textOf(recommendation), recommendation.code).not.toMatch(ROOT_CAUSE);
      }
    }
  });

  it('writes expectedOutcome as prose, not a one-word promise', () => {
    for (const recommendation of everyRecommendationFor('google_ads')) {
      expect(recommendation.expectedOutcome.length, recommendation.code).toBeGreaterThan(60);
    }
  });
});

/* ---------------------------------------------------------------- *
 * Platform isolation
 * ---------------------------------------------------------------- */

describe('platform isolation', () => {
  /**
   * Hand-written rather than imported, then checked against the engine's own
   * list below. The engine must defend at least this much; a future edit that
   * weakens FOREIGN_PLATFORM_TERMS fails here rather than passing quietly.
   */
  const META_ONLY = [
    /creative fatigue/i,
    /audience overlap/i,
    /\bpixel\b/i,
    /conversions api/i,
    /ads manager/i,
    /\bad set\b/i,
    /link ctr/i,
    /\bplacements?\b/i,
    /\bfrequency\b/i,
  ];

  const GOOGLE_ONLY = [
    /negative keyword/i,
    /\bkeywords?\b/i,
    /search terms?\b/i,
    /match type/i,
    /quality score/i,
    /ad strength/i,
    /impression share/i,
    /\bad group\b/i,
  ];

  const FORBIDDEN: Record<Platform, RegExp[]> = { google_ads: META_ONLY, meta_ads: GOOGLE_ONLY };

  it('never gives Google advice that belongs to Meta', () => {
    for (const recommendation of everyRecommendationFor('google_ads')) {
      const text = textOf(recommendation);
      for (const pattern of META_ONLY) {
        expect(text, `${recommendation.code} leaked ${pattern} into Google advice`).not.toMatch(pattern);
      }
    }
  });

  it('never tells a Meta advertiser to add negative keywords', () => {
    for (const recommendation of everyRecommendationFor('meta_ads')) {
      const text = textOf(recommendation);
      for (const pattern of GOOGLE_ONLY) {
        expect(text, `${recommendation.code} leaked ${pattern} into Meta advice`).not.toMatch(pattern);
      }
    }
  });

  /**
   * Field by field, for every business model. The previous version of this
   * suite joined the fields together and ran on a fixture with no limitations,
   * so a leak confined to the limitations list could not be seen.
   */
  it.each(PLATFORMS)('blocks the other platform in every field of a %s recommendation', (platform) => {
    for (const model of ['transactional', 'lead_generation', 'local_footfall', 'mixed', 'unknown']) {
      const industry = Object.entries(INDUSTRY_BUSINESS_MODEL).find(([, value]) => value === model)?.[0] ?? null;
      for (const recommendation of everyRecommendationFor(platform, { industry })) {
        for (const [field, text] of fieldsOf(recommendation)) {
          for (const pattern of FORBIDDEN[platform]) {
            expect(text, `${recommendation.code}/${industry}/${field} leaked ${pattern}`).not.toMatch(pattern);
          }
        }
      }
    }
  });

  it('defends at least the vocabulary this suite blocks', () => {
    for (const platform of PLATFORMS) {
      const engineSource = FOREIGN_PLATFORM_TERMS[platform].map((pattern) => pattern.source).join('|');
      const engine = new RegExp(engineSource, 'i');
      const samples: Record<Platform, string[]> = {
        meta_ads: ['negative keywords', 'keyword', 'search terms', 'match types', 'Quality Score', 'ad strength', 'impression share', 'ad group'],
        google_ads: ['creative fatigue', 'audience overlap', 'pixel', 'Conversions API', 'Ads Manager', 'ad set', 'Link CTR', 'placement', 'frequency'],
      };
      for (const sample of samples[platform]) {
        expect(engine.test(sample), `${platform} guard misses "${sample}"`).toBe(true);
      }
    }
  });

  it('gives genuinely different advice per platform for the same finding', () => {
    for (const [findingCode] of EXPECTED_MAPPING) {
      const [google] = buildRecommendations([finding(findingCode)], GOOGLE);
      const [meta] = buildRecommendations([finding(findingCode)], META);
      expect(google.code, findingCode).toBe(meta.code);
      expect(google.suggestedActions, findingCode).not.toEqual(meta.suggestedActions);
    }
  });

  it('names the Google search terms report when CTR is low on Google', () => {
    const [recommendation] = buildRecommendations([finding('LOW_CTR_VS_ACCOUNT')], GOOGLE);
    expect(recommendation.suggestedActions.join(' ')).toMatch(/search terms report/i);
    expect(recommendation.expectedOutcome).toMatch(/ad relevance/i);
  });

  it('names creative fatigue and the link CTR caveat when link CTR is low on Meta', () => {
    const [recommendation] = buildRecommendations([finding('LOW_CTR_VS_ACCOUNT')], META);
    expect(recommendation.title).toMatch(/link click-through rate/i);
    expect(recommendation.suggestedActions.join(' ')).toMatch(/creative fatigue/i);
    expect(recommendation.limitations.join(' ')).toMatch(/not the same measurement as a Google Ads click-through rate/i);
  });

  it('overrides the Meta expectedOutcome rather than reusing the Google one', () => {
    const [google] = buildRecommendations([finding('LOW_CTR_VS_ACCOUNT')], GOOGLE);
    const [meta] = buildRecommendations([finding('LOW_CTR_VS_ACCOUNT')], META);
    expect(meta.expectedOutcome).not.toBe(google.expectedOutcome);
    expect(meta.expectedOutcome).toMatch(/creative fatigue, audience fit or placement mix/i);
    expect(meta.expectedOutcome).toMatch(/link clicks/i);
    expect(meta.expectedOutcome).not.toMatch(/keyword/i);
  });

  it('warns on Meta that Results depends on the chosen objective', () => {
    const texts = everyRecommendationFor('meta_ads').map((item) => textOf(item)).join('\n');
    expect(texts).toMatch(/Results counts whatever the objective defines|objective defines/i);
  });

  it('every library definition supplies actions for both platforms', () => {
    for (const [code, definition] of Object.entries(RECOMMENDATION_LIBRARY)) {
      for (const platform of PLATFORMS) {
        expect(definition.platforms[platform]?.suggestedActions.length, `${code}/${platform}`).toBeGreaterThan(0);
      }
    }
  });
});

/* ---------------------------------------------------------------- *
 * Metric naming — the systematic form of the missing-override defect
 * ---------------------------------------------------------------- */

describe('platform metric naming', () => {
  it.each(PLATFORMS)('never names the other platform%s metrics in %s copy', (platform) => {
    for (const recommendation of everyRecommendationFor(platform)) {
      const fields = fieldsOf(recommendation).filter(([field]) => field !== 'problem' && !field.startsWith('limitation'));
      for (const [field, text] of fields) {
        for (const pattern of FOREIGN_METRIC_NAMES[platform]) {
          expect(text, `${recommendation.code}/${field} used ${pattern}`).not.toMatch(pattern);
        }
      }
    }
  });

  it('gives Meta its own words for the conversion-rate recommendation', () => {
    const [google] = buildRecommendations([finding('LOW_CONVERSION_RATE_VS_ACCOUNT')], GOOGLE);
    const [meta] = buildRecommendations([finding('LOW_CONVERSION_RATE_VS_ACCOUNT')], META);

    expect(google.title).toMatch(/conversion rate/i);
    expect(meta.title).not.toMatch(/conversion rate/i);
    expect(meta.title).toMatch(/link clicks into results/i);
    expect(meta.problem).toMatch(/results/i);
    expect(meta.problem).not.toMatch(/convert a far smaller share of their clicks/i);
    // Meta's own "result rate" is a different quantity; say so rather than
    // letting the reader reconcile two numbers that cannot match.
    expect(meta.limitations.join(' ')).toMatch(/result rate shown in Ads Manager divides results by impressions/i);
  });

  it('says results, not conversions, in the Meta spend recommendation', () => {
    const [meta] = buildRecommendations([finding('SPEND_NO_CONVERSIONS')], META);
    expect(meta.title).toMatch(/without recording a result/i);
    expect(meta.problem).toMatch(/records no results against them/i);
    expect(meta.problem).not.toMatch(/\bno conversions\b/i);
  });

  it('no longer tells every advertiser their outcome is a purchase', () => {
    const [meta] = buildRecommendations([finding('SPEND_NO_CONVERSIONS')], META);
    expect(meta.suggestedActions.join(' ')).not.toMatch(/never report a purchase/i);
    expect(meta.suggestedActions.join(' ')).toMatch(/will not report the outcome you are judging it on/i);
  });

  it('gives every definition a per-platform title, problem and outcome or a genuinely shared one', () => {
    for (const [code, definition] of Object.entries(RECOMMENDATION_LIBRARY)) {
      for (const field of ['title', 'problem', 'expectedOutcome'] as const) {
        for (const platform of PLATFORMS) {
          const text = resolvePlatformText(definition[field], platform);
          expect(typeof text, `${code}.${field} on ${platform}`).toBe('string');
          expect(text.trim(), `${code}.${field} on ${platform}`).not.toBe('');
          for (const pattern of FOREIGN_METRIC_NAMES[platform]) {
            expect(text, `${code}.${field} on ${platform} used ${pattern}`).not.toMatch(pattern);
          }
        }
      }
    }
  });
});

/* ---------------------------------------------------------------- *
 * The pass-through guard
 * ---------------------------------------------------------------- */

describe('limitation pass-through guard', () => {
  it('throws under a test runner, so a leak cannot pass as a green build', () => {
    expect(getVocabularyMode()).toBe('throw');
  });

  it.each(GOOGLE_LEAK)('refuses to print %s in a Meta report', (limitation) => {
    expect(() =>
      buildRecommendations([finding('LOW_CTR_VS_ACCOUNT', { limitations: [limitation] })], META),
    ).toThrow(/other platform's vocabulary/i);
  });

  it.each(META_LEAK)('refuses to print %s in a Google report', (limitation) => {
    expect(() =>
      buildRecommendations([finding('LOW_CTR_VS_ACCOUNT', { limitations: [limitation] })], GOOGLE),
    ).toThrow(/other platform's vocabulary/i);
  });

  it('names the finding that supplied the bad text', () => {
    expect(() =>
      buildRecommendations([finding('HIGH_CPC_VS_ACCOUNT', { limitations: [GOOGLE_LEAK[2]] })], META),
    ).toThrow(/HIGH_CPC_VS_ACCOUNT/);
  });

  it('drops rather than throws in production mode, and keeps the rest', () => {
    withVocabularyMode('drop', () => {
      clearVocabularyViolations();
      const [recommendation] = buildRecommendations(
        [
          finding('LOW_CTR_VS_ACCOUNT', {
            limitations: [GOOGLE_LEAK[0], 'Only two campaigns had impressions to compare.'],
          }),
        ],
        META,
      );
      const joined = recommendation.limitations.join('\n');
      expect(joined).not.toMatch(/quality score/i);
      expect(joined).toContain('Only two campaigns had impressions to compare.');
      // The recommendation itself is still complete.
      expect(recommendation.limitations.length).toBeGreaterThan(1);
      expect(recommendation.suggestedActions.length).toBeGreaterThan(0);
    });
  });

  it('records what it dropped so a dropped caveat is not invisible', () => {
    withVocabularyMode('drop', () => {
      clearVocabularyViolations();
      buildRecommendations([finding('LOW_CTR_VS_ACCOUNT', { limitations: [GOOGLE_LEAK[0]] })], META);
      const violations = recentVocabularyViolations();
      expect(violations).toHaveLength(1);
      expect(violations[0]).toMatchObject({
        platform: 'meta_ads',
        recommendationCode: 'REC_INVESTIGATE_LOW_CTR',
        source: 'LOW_CTR_VS_ACCOUNT',
      });
      expect(violations[0].term.toLowerCase()).toMatch(/keyword|quality score|search term/);
      clearVocabularyViolations();
      expect(recentVocabularyViolations()).toHaveLength(0);
    });
  });

  it('lets platform-correct limitations through on their own platform', () => {
    const [google] = buildRecommendations([finding('LOW_CTR_VS_ACCOUNT', { limitations: [GOOGLE_LEAK[0]] })], GOOGLE);
    expect(google.limitations).toContain(GOOGLE_LEAK[0]);

    const [meta] = buildRecommendations([finding('LOW_CTR_VS_ACCOUNT', { limitations: [META_LEAK[0]] })], META);
    expect(meta.limitations).toContain(META_LEAK[0]);
  });

  it('ignores a non-string limitation instead of printing it', () => {
    const junk = [null, 42, { text: 'nope' }] as unknown as string[];
    const [recommendation] = buildRecommendations(
      [finding('ZERO_IMPRESSIONS', { limitations: junk })],
      GOOGLE,
    );
    expect(recommendation.limitations.every((item) => typeof item === 'string')).toBe(true);
    expect(recommendation.limitations.length).toBeGreaterThan(0);
  });
});

/* ---------------------------------------------------------------- *
 * Industry / business model
 * ---------------------------------------------------------------- */

describe('industry awareness', () => {
  it('classifies every industry and subcategory the registry defines', () => {
    const unclassified = classifiableIndustryIds().filter((id) => !(id in INDUSTRY_BUSINESS_MODEL));
    expect(unclassified, 'industries with no business model in recommendations.ts').toEqual([]);
  });

  it('classifies nothing the registry does not define', () => {
    const known = new Set(classifiableIndustryIds());
    const extra = Object.keys(INDUSTRY_BUSINESS_MODEL).filter((id) => !known.has(id));
    expect(extra, 'business models for industries that no longer exist').toEqual([]);
  });

  it('only uses business models it declares', () => {
    for (const [id, model] of Object.entries(INDUSTRY_BUSINESS_MODEL)) {
      expect(BUSINESS_MODELS, id).toContain(model);
    }
  });

  it('covers the registry at full strength: every parent industry, every subcategory', () => {
    // A sanity check on the registry itself, so a shrinking taxonomy is visible.
    expect(INDUSTRY_DEFINITIONS.length).toBeGreaterThanOrEqual(20);
    expect(classifiableIndustryIds()).toContain('automotive-for-sale');
    expect(classifiableIndustryIds()).toContain('automotive-repair-service-parts');
  });

  it.each([
    ['ecommerce', 'transactional'],
    ['apparel-fashion-jewelry', 'transactional'],
    ['legal-services', 'lead_generation'],
    ['dental', 'lead_generation'],
    ['finance-insurance', 'lead_generation'],
    ['restaurants-food', 'local_footfall'],
    ['beauty-personal-care', 'local_footfall'],
    ['animals-pets', 'mixed'],
    ['automotive', 'mixed'],
    ['other', 'unknown'],
  ])('reads %s as %s', (industry, model) => {
    expect(businessModelFor(industry)).toBe(model);
  });

  it('accepts the aliases and spellings the registry accepts', () => {
    expect(businessModelFor('restaurant')).toBe('local_footfall');
    expect(businessModelFor('Real Estate')).toBe('lead_generation');
    expect(businessModelFor('law-firm')).toBe('lead_generation');
    expect(businessModelFor('online-store')).toBe('transactional');
  });

  it('lets the subcategory decide where the parent industry cannot', () => {
    expect(businessModelFor('automotive')).toBe('mixed');
    expect(businessModelFor('automotive', 'automotive-for-sale')).toBe('lead_generation');
    expect(businessModelFor('automotive', 'automotive-repair-service-parts')).toBe('local_footfall');
    // A subcategory passed as the industry addresses itself, not its parent.
    expect(businessModelFor('automotive-repair-service-parts')).toBe('local_footfall');
  });

  it('answers unknown rather than guessing', () => {
    for (const value of [null, undefined, '', '   ', 'not-an-industry', 'crypto-mining']) {
      expect(businessModelFor(value), String(value)).toBe('unknown');
    }
  });
});

describe('industry-aware copy', () => {
  const CONVERSION_SENSITIVE = [
    'REC_ESTABLISH_CONVERSION_TRACKING',
    'REC_REVIEW_NON_CONVERTING_SPEND',
    'REC_INVESTIGATE_HIGH_CPA',
    'REC_INVESTIGATE_LOW_CONVERSION_RATE',
    'REC_ADD_CONVERSION_VALUES',
  ];

  function recommendation(code: string, context: Partial<RecommendationContext>): Recommendation {
    const [result] = buildRecommendations([finding(code)], { platform: 'google_ads', ...context });
    return result;
  }

  it('stops telling a restaurant to debug its checkout', () => {
    const restaurant = recommendation('LOW_CONVERSION_RATE_VS_ACCOUNT', { industry: 'restaurants-food' });
    expect(restaurant.limitations.join(' ')).not.toMatch(/checkout/i);
    expect(restaurant.limitations.join(' ')).toMatch(/a call that went unanswered|visit that was never recorded/i);

    const shop = recommendation('LOW_CONVERSION_RATE_VS_ACCOUNT', { industry: 'ecommerce' });
    expect(shop.limitations.join(' ')).toMatch(/checkout failures/i);

    const firm = recommendation('LOW_CONVERSION_RATE_VS_ACCOUNT', { industry: 'legal-services' });
    expect(firm.limitations.join(' ')).toMatch(/form that fails to submit/i);
    expect(firm.limitations.join(' ')).not.toMatch(/checkout/i);
  });

  it('names both possibilities when the industry cannot settle it', () => {
    for (const industry of [null, 'other', 'animals-pets', 'automotive']) {
      const unsettled = recommendation('LOW_CONVERSION_RATE_VS_ACCOUNT', { industry });
      const text = unsettled.limitations.join(' ');
      expect(text, String(industry)).toMatch(/form that fails to submit/i);
      expect(text, String(industry)).toMatch(/broken checkout/i);
      expect(text, String(industry)).toMatch(/phone call/i);
    }
  });

  it('stops telling every industry to confirm its purchase value', () => {
    const firm = recommendation('MISSING_CONVERSION_VALUE', { industry: 'legal-services' });
    expect(firm.suggestedActions.join(' ')).not.toMatch(/transaction value|purchase value/i);
    expect(firm.suggestedActions.join(' ')).toMatch(/estimated value per enquiry type/i);

    const shop = recommendation('MISSING_CONVERSION_VALUE', { industry: 'ecommerce' });
    expect(shop.suggestedActions.join(' ')).toMatch(/transaction value is passed with the conversion/i);

    const salon = recommendation('MISSING_CONVERSION_VALUE', { industry: 'beauty-personal-care' });
    expect(salon.suggestedActions.join(' ')).toMatch(/booking or a visit is worth/i);
    expect(salon.suggestedActions.join(' ')).not.toMatch(/transaction value|purchase value/i);
  });

  it('uses the platform dialect for the industry copy too', () => {
    const [meta] = buildRecommendations([finding('MISSING_CONVERSION_VALUE')], { ...META, industry: 'ecommerce' });
    expect(meta.suggestedActions.join(' ')).toMatch(/purchase value is sent with the event/i);
    expect(meta.suggestedActions.join(' ')).not.toMatch(/transaction value/i);
  });

  it('attaches the business-model caveat only where a conversion means something', () => {
    for (const [findingCode, recommendationCode] of EXPECTED_MAPPING) {
      const result = recommendation(findingCode, { industry: 'legal-services' });
      const carriesCaveat = result.limitations.some((item) => /usually record an enquiry rather than a sale/i.test(item));
      expect(carriesCaveat, recommendationCode).toBe(CONVERSION_SENSITIVE.includes(recommendationCode));
    }
  });

  it('says what a counted outcome most likely is, for each business model', () => {
    const expectations: Array<[string | null, RegExp]> = [
      ['ecommerce', /most likely a sale/i],
      ['legal-services', /usually record an enquiry rather than a sale/i],
      ['restaurants-food', /by phone, by booking or in person/i],
      ['animals-pets', /covers both businesses that sell online/i],
      [null, /does not know how this business turns a click into an outcome/i],
    ];
    for (const [industry, pattern] of expectations) {
      const result = recommendation('MISSING_CONVERSION_TRACKING', { industry });
      expect(result.limitations.join(' '), String(industry)).toMatch(pattern);
    }
  });

  it('hedges the industry claim instead of asserting it', () => {
    // The industry makes a reading LIKELY. The file cannot confirm it, and the
    // copy must not pretend otherwise.
    const shop = recommendation('MISSING_CONVERSION_TRACKING', { industry: 'ecommerce' });
    expect(shop.limitations.join(' ')).toMatch(/usually|most likely/i);
  });

  it('gives a different action set to each business model', () => {
    const seen = new Map<BusinessModel, string>();
    for (const [industry, model] of Object.entries(INDUSTRY_BUSINESS_MODEL)) {
      const actions = recommendation('MISSING_CONVERSION_TRACKING', { industry }).suggestedActions.join('\n');
      const previous = seen.get(model);
      if (previous) expect(actions, `${industry} disagrees with another ${model} industry`).toBe(previous);
      else seen.set(model, actions);
    }
    expect(new Set(seen.values()).size).toBe(seen.size);
  });

  it('changes nothing about priority, evidence or codes', () => {
    const plain = buildRecommendations(ALL_FINDING_CODES.map((code) => finding(code)), GOOGLE);
    const withIndustry = buildRecommendations(ALL_FINDING_CODES.map((code) => finding(code)), {
      ...GOOGLE,
      industry: 'restaurants-food',
    });
    expect(withIndustry.map((item) => item.code)).toEqual(plain.map((item) => item.code));
    expect(withIndustry.map((item) => item.priority)).toEqual(plain.map((item) => item.priority));
    expect(withIndustry.map((item) => item.evidence)).toEqual(plain.map((item) => item.evidence));
  });

  it('builds cleanly for every industry in the registry, on both platforms', () => {
    for (const platform of PLATFORMS) {
      for (const id of classifiableIndustryIds()) {
        expect(() => everyRecommendationFor(platform, { industry: id }), `${platform}/${id}`).not.toThrow();
      }
    }
  });
});

/* ---------------------------------------------------------------- *
 * Confidence — the firmness of the advice, computed not declared
 * ---------------------------------------------------------------- */

describe('recommendation confidence', () => {
  /** Codes whose rule fires on a fact the file settles by itself. */
  const HARD_FACT = [
    'CLICKS_NO_IMPRESSIONS',
    'DUPLICATE_CAMPAIGN_ROWS',
    'INVALID_NUMERIC_VALUES',
    'NEGATIVE_VALUES',
    'ZERO_IMPRESSIONS',
    'MISSING_CONVERSION_TRACKING',
    'MISSING_CONVERSION_VALUE',
  ];

  /** Codes whose rule fires on a multiplier we chose ourselves. */
  const CHOSEN_THRESHOLD = [
    'SPEND_CONCENTRATION',
    'LOW_CTR_VS_ACCOUNT',
    'HIGH_CPA_VS_ACCOUNT',
    'HIGH_CPC_VS_ACCOUNT',
    'LOW_CONVERSION_RATE_VS_ACCOUNT',
  ];

  function confidenceOf(code: string, overrides: Partial<Finding> = {}, count = 1): Confidence {
    const findings = Array.from({ length: count }, (_, index) =>
      finding(code, { affectedCampaigns: [`Campaign ${index}`], ...overrides }),
    );
    const [recommendation] = buildRecommendations(findings, GOOGLE);
    return recommendation.confidence as Confidence;
  }

  it('states a confidence on every recommendation, on both platforms', () => {
    for (const platform of PLATFORMS) {
      for (const recommendation of everyRecommendationFor(platform)) {
        expect(CONFIDENCE_LEVELS, recommendation.code).toContain(recommendation.confidence);
      }
    }
  });

  it('declares a threshold kind for every definition, from the contract vocabulary', () => {
    for (const [code, definition] of Object.entries(RECOMMENDATION_LIBRARY)) {
      expect(THRESHOLD_KINDS, code).toContain(definition.thresholdKind);
    }
  });

  // The spec's own carve-out: clicks exceeding impressions is not in doubt.
  // Only the CAUSE is, and the copy investigates rather than asserts it.
  it('reads a hard data-quality constraint as high confidence', () => {
    for (const code of HARD_FACT) {
      expect(confidenceOf(code), code).toBe('high');
    }
  });

  it('never calls a single internal ratio comparison high', () => {
    for (const code of CHOSEN_THRESHOLD) {
      expect(confidenceOf(code), code).toBe('low');
    }
  });

  it('refuses high confidence for a chosen threshold however many findings corroborate it', () => {
    for (const code of CHOSEN_THRESHOLD) {
      for (let count = 1; count <= 10; count += 1) {
        expect(confidenceOf(code, {}, count), `${code} x${count}`).not.toBe('high');
      }
    }
  });

  it('lets corroboration lift a chosen threshold from low to medium, and no further', () => {
    for (const code of CHOSEN_THRESHOLD) {
      expect(confidenceOf(code, {}, 1), code).toBe('low');
      expect(confidenceOf(code, {}, 2), code).toBe('medium');
      expect(confidenceOf(code, {}, 7), code).toBe('medium');
    }
  });

  it('lets detection lower the level', () => {
    expect(confidenceOf('CLICKS_NO_IMPRESSIONS', { confidence: 'low' })).toBe('low');
    expect(confidenceOf('CLICKS_NO_IMPRESSIONS', { confidence: 'medium' })).toBe('medium');
    expect(confidenceOf('IMPRESSIONS_NO_CLICKS', { confidence: 'low' })).toBe('low');
  });

  // Detection sees one rule's view of the file. It cannot know whether the
  // threshold it fired on was a measurement or a number we invented, so it is
  // allowed to doubt the evidence and not to vouch for it.
  it('never lets detection raise the level', () => {
    for (const code of CHOSEN_THRESHOLD) {
      expect(confidenceOf(code, { confidence: 'high' }), code).toBe('low');
      expect(confidenceOf(code, { confidence: 'high' }, 5), code).toBe('medium');
    }
  });

  it('degrades gracefully when detection has not populated Finding.confidence', () => {
    for (const code of ALL_FINDING_CODES) {
      const withField = confidenceOf(code, { confidence: undefined });
      const withoutField = confidenceOf(code);
      expect(withField, code).toBe(withoutField);
    }
  });

  it('takes the weakest contributing finding, not the strongest', () => {
    const [recommendation] = buildRecommendations(
      [
        finding('NEGATIVE_VALUES', { affectedCampaigns: ['A'], confidence: 'high' }),
        finding('NEGATIVE_VALUES', { affectedCampaigns: ['B'], confidence: 'low' }),
      ],
      GOOGLE,
    );
    expect(recommendation.confidence).toBe('low');
  });

  it("honours a threshold kind the finding declares over the library's default", () => {
    // Detection is populating `thresholdKind` in parallel. When it says a rule
    // fired on something harder than the library assumed, that wins.
    expect(confidenceOf('LOW_CTR_VS_ACCOUNT', { thresholdKind: 'hard_constraint' })).toBe('high');
    // And when it says something softer, that wins too.
    expect(confidenceOf('NEGATIVE_VALUES', { thresholdKind: 'internal_heuristic' })).toBe('low');
  });

  it('treats an unrecognised threshold kind as the library default rather than guessing', () => {
    const junk = { thresholdKind: 'vibes' } as unknown as Partial<Finding>;
    expect(confidenceOf('NEGATIVE_VALUES', junk)).toBe('high');
    expect(confidenceOf('LOW_CTR_VS_ACCOUNT', junk)).toBe('low');
  });

  it('accepts every threshold kind the contract defines without throwing', () => {
    for (const kind of THRESHOLD_KINDS as readonly ThresholdKind[]) {
      const level = confidenceOf('SPEND_NO_CONVERSIONS', { thresholdKind: kind });
      expect(CONFIDENCE_LEVELS, kind).toContain(level);
    }
  });

  it('does not depend on the platform, the industry or the reporting period', () => {
    for (const code of ALL_FINDING_CODES) {
      const [google] = buildRecommendations([finding(code)], GOOGLE);
      const [meta] = buildRecommendations([finding(code)], META);
      const [restaurant] = buildRecommendations([finding(code)], { ...GOOGLE, industry: 'restaurants-food' });
      const [undated] = buildRecommendations([finding(code)], { ...GOOGLE, reportingPeriod: null });
      expect(meta.confidence, code).toBe(google.confidence);
      expect(restaurant.confidence, code).toBe(google.confidence);
      expect(undated.confidence, code).toBe(google.confidence);
    }
  });

  /**
   * The headline number, asserted rather than described: how much of this
   * library is firm advice. It is deliberately lopsided. Everything high is a
   * statement about the FILE — a missing column, a contradictory row, a
   * duplicate, a negative count. Everything that compares a campaign against
   * its own account's average is low until something corroborates it.
   *
   * If this count moves, someone has either added a rule or quietly promoted a
   * heuristic, and both deserve to be looked at.
   */
  it('reports a distribution weighted towards the data, not towards performance claims', () => {
    const counts: Record<Confidence, number> = { high: 0, medium: 0, low: 0 };
    for (const recommendation of everyRecommendationFor('google_ads')) {
      counts[recommendation.confidence as Confidence] += 1;
    }
    expect(counts).toEqual({ high: 7, medium: 2, low: 5 });
    expect(counts.high).toBe(HARD_FACT.length);
    expect(counts.low).toBe(CHOSEN_THRESHOLD.length);
  });

  it('exposes the same rule the builder uses, as a pure function', () => {
    const definition = RECOMMENDATION_LIBRARY.LOW_CTR_VS_ACCOUNT;
    const findings = [finding('LOW_CTR_VS_ACCOUNT')];
    expect(recommendationConfidence(definition, findings)).toBe('low');
    expect(recommendationConfidence(definition, findings)).toBe(
      buildRecommendations(findings, GOOGLE)[0].confidence,
    );
    // No findings at all is still answerable: fall back to the rule's own kind.
    expect(CONFIDENCE_LEVELS).toContain(recommendationConfidence(definition, []));
  });
});

/* ---------------------------------------------------------------- *
 * requiredNextData — name the missing file, do not hedge the advice
 * ---------------------------------------------------------------- */

describe('requiredNextData', () => {
  it('names at least one thing on every recommendation, for every business model', () => {
    for (const platform of PLATFORMS) {
      for (const industry of [...Object.keys(INDUSTRY_BUSINESS_MODEL), null]) {
        for (const recommendation of everyRecommendationFor(platform, { industry })) {
          const items = recommendation.requiredNextData ?? [];
          expect(items.length, `${recommendation.code}/${platform}/${industry}`).toBeGreaterThan(0);
          for (const item of items) {
            expect(typeof item).toBe('string');
            expect(item.trim()).not.toBe('');
          }
        }
      }
    }
  });

  it('every definition declares shared and platform-specific next data', () => {
    for (const [code, definition] of Object.entries(RECOMMENDATION_LIBRARY)) {
      expect(definition.requiredNextData.length, `${code} shared`).toBeGreaterThan(0);
      for (const platform of PLATFORMS) {
        expect(
          definition.platforms[platform].extraRequiredNextData.length,
          `${code}/${platform}`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it('does not repeat itself', () => {
    for (const platform of PLATFORMS) {
      for (const recommendation of everyRecommendationFor(platform)) {
        const items = recommendation.requiredNextData ?? [];
        expect(new Set(items).size, recommendation.code).toBe(items.length);
      }
    }
  });

  it('asks a Google advertiser for a search terms export, and a Meta advertiser never does', () => {
    const google = everyRecommendationFor('google_ads')
      .flatMap((recommendation) => recommendation.requiredNextData ?? [])
      .join('\n');
    expect(google).toMatch(/search terms report/i);
    expect(google).toMatch(/quality score/i);

    const meta = everyRecommendationFor('meta_ads')
      .flatMap((recommendation) => recommendation.requiredNextData ?? [])
      .join('\n');
    expect(meta).not.toMatch(/search terms?/i);
    expect(meta).not.toMatch(/quality score/i);
    expect(meta).not.toMatch(/negative keywords?/i);
  });

  it('asks a Meta advertiser for a placement breakdown, and a Google advertiser never does', () => {
    const meta = everyRecommendationFor('meta_ads')
      .flatMap((recommendation) => recommendation.requiredNextData ?? [])
      .join('\n');
    expect(meta).toMatch(/placement breakdown/i);
    expect(meta).toMatch(/frequency/i);

    const google = everyRecommendationFor('google_ads')
      .flatMap((recommendation) => recommendation.requiredNextData ?? [])
      .join('\n');
    expect(google).not.toMatch(/\bplacements?\b/i);
    expect(google).not.toMatch(/\bfrequency\b/i);
    expect(google).not.toMatch(/\bpixel\b/i);
  });

  it('names a longer reporting period, conversion values and tracking where those are what is missing', () => {
    const [period] = buildRecommendations([finding('LOW_CTR_VS_ACCOUNT')], GOOGLE);
    expect((period.requiredNextData ?? []).join(' ')).toMatch(/longer reporting period/i);

    const [value] = buildRecommendations([finding('HIGH_CPA_VS_ACCOUNT')], GOOGLE);
    expect((value.requiredNextData ?? []).join(' ')).toMatch(/value of each conversion|closed-sale/i);

    const [tracking] = buildRecommendations([finding('MISSING_CONVERSION_TRACKING')], GOOGLE);
    expect((tracking.requiredNextData ?? []).join(' ')).toMatch(/conversion actions configured/i);
  });

  it('carries no number, and promises nothing', () => {
    const PERCENT = /\d+\s*%/;
    const ANY_DIGIT = /\d/;
    const PROMISE = /\b(?:will|guaranteed?|expect(?:ed)?\s+to)\s+(?:increase|decrease|reduce|lower|improve|boost|double|halve|save|lift|grow|drop)/i;
    for (const platform of PLATFORMS) {
      for (const recommendation of everyRecommendationFor(platform)) {
        for (const item of recommendation.requiredNextData ?? []) {
          expect(item, `${recommendation.code} requiredNextData`).not.toMatch(PERCENT);
          expect(item, `${recommendation.code} requiredNextData`).not.toMatch(ANY_DIGIT);
          expect(item, `${recommendation.code} requiredNextData`).not.toMatch(PROMISE);
        }
      }
    }
  });

  /**
   * The mutation check the spec asked for. The guard is only a guard if a
   * deliberately planted leak fails the build, so plant one — in each half of
   * the field, since they travel through different code paths — and prove it
   * does. Restored in `finally`: the library is a module-level singleton and
   * every other test in this file reads it.
   */
  it('fails when a Google phrase is planted in Meta requiredNextData', () => {
    const variant = RECOMMENDATION_LIBRARY.LOW_CTR_VS_ACCOUNT.platforms.meta_ads;
    const original = variant.extraRequiredNextData;
    try {
      variant.extraRequiredNextData = ['A search terms report for the affected ad groups.'];
      expect(() => buildRecommendations([finding('LOW_CTR_VS_ACCOUNT')], META)).toThrow(
        /other platform's vocabulary/i,
      );
    } finally {
      variant.extraRequiredNextData = original;
    }
    expect(() => buildRecommendations([finding('LOW_CTR_VS_ACCOUNT')], META)).not.toThrow();
  });

  it('fails when a Google phrase is planted in the shared requiredNextData', () => {
    const definition = RECOMMENDATION_LIBRARY.ZERO_IMPRESSIONS;
    const original = definition.requiredNextData;
    try {
      definition.requiredNextData = ['The Quality Score of the affected keywords.'];
      expect(() => buildRecommendations([finding('ZERO_IMPRESSIONS')], META)).toThrow(
        /other platform's vocabulary/i,
      );
      // ...and is perfectly acceptable on the platform it was written for.
      expect(() => buildRecommendations([finding('ZERO_IMPRESSIONS')], GOOGLE)).not.toThrow();
    } finally {
      definition.requiredNextData = original;
    }
  });

  it('fails when a Meta phrase is planted in Google requiredNextData', () => {
    const variant = RECOMMENDATION_LIBRARY.HIGH_CPC_VS_ACCOUNT.platforms.google_ads;
    const original = variant.extraRequiredNextData;
    try {
      variant.extraRequiredNextData = ['A placement breakdown showing creative fatigue in Ads Manager.'];
      expect(() => buildRecommendations([finding('HIGH_CPC_VS_ACCOUNT')], GOOGLE)).toThrow(
        /other platform's vocabulary/i,
      );
    } finally {
      variant.extraRequiredNextData = original;
    }
  });

  it('records the planted leak rather than printing it when production drops instead of throwing', () => {
    const variant = RECOMMENDATION_LIBRARY.LOW_CTR_VS_ACCOUNT.platforms.meta_ads;
    const original = variant.extraRequiredNextData;
    withVocabularyMode('drop', () => {
      clearVocabularyViolations();
      try {
        variant.extraRequiredNextData = ['A search terms report for the affected campaigns.', ...original];
        const [recommendation] = buildRecommendations([finding('LOW_CTR_VS_ACCOUNT')], META);
        expect((recommendation.requiredNextData ?? []).join(' ')).not.toMatch(/search terms/i);
        expect(recommendation.requiredNextData?.length).toBeGreaterThan(0);
        const violations = recentVocabularyViolations();
        expect(violations).toHaveLength(1);
        expect(violations[0].source).toBe('library.extraRequiredNextData');
      } finally {
        variant.extraRequiredNextData = original;
        clearVocabularyViolations();
      }
    });
  });
});

/* ---------------------------------------------------------------- *
 * The "not vague" guarantee
 * ---------------------------------------------------------------- */

describe('no vague advice', () => {
  /**
   * The four the spec names, plus the family they belong to: an optimise-verb
   * applied to a generic noun and then STOPPING. "Improve your ads" is useless
   * not because of the verb but because the sentence ends before it says what
   * to look at. Anchored at both ends for exactly that reason — "Review ad
   * relevance and keyword-to-ad match for the affected campaigns" uses the
   * same verb and is advice someone can follow.
   */
  const VAGUE_IMPERATIVE =
    /^(?:improve|optimi[sz]e|enhance|boost|increase|grow|reduce|lower|cut|fix|refine|tighten|review|check|monitor|analy[sz]e|maximi[sz]e|minimi[sz]e)\s+(?:your\s+|the\s+)?(?:ads?|ad copy|ad creative|campaigns?|costs?|spend|budgets?|conversions?|results?|performance|targeting|keywords?|creatives?|audiences?|account)\s*\.?$/i;

  const SPEC_EXAMPLES = [
    'Improve your ads',
    'Optimize your campaign',
    'Reduce your costs',
    'Increase your conversions',
    'Optimise your campaigns.',
    'Review your account.',
    'Fix the targeting',
  ];

  // A blocklist that catches nothing is not a guard. Prove it bites first.
  it('recognises the vague recommendations the spec names', () => {
    for (const example of SPEC_EXAMPLES) {
      expect(VAGUE_IMPERATIVE.test(example), example).toBe(true);
    }
  });

  it('does not mistake specific advice for vague advice', () => {
    const specific = [
      'Review ad relevance and keyword-to-ad match for the affected campaigns.',
      'Check the landing page each campaign sends to, and whether it still loads and still matches the promise in the ad.',
      'Reduce the budget on the concentrated campaigns only after comparing them with the rest of the account.',
      'Improve your ads by rewriting the headline nearest the query the search terms report shows.',
    ];
    for (const sentence of specific) {
      expect(VAGUE_IMPERATIVE.test(sentence), sentence).toBe(false);
    }
  });

  it('never issues a vague imperative as a whole suggested action', () => {
    for (const platform of PLATFORMS) {
      for (const industry of [...Object.keys(INDUSTRY_BUSINESS_MODEL), null]) {
        for (const recommendation of everyRecommendationFor(platform, { industry })) {
          for (const action of recommendation.suggestedActions) {
            expect(VAGUE_IMPERATIVE.test(action), `${recommendation.code}: "${action}"`).toBe(false);
          }
          for (const item of recommendation.requiredNextData ?? []) {
            expect(VAGUE_IMPERATIVE.test(item), `${recommendation.code}: "${item}"`).toBe(false);
          }
        }
      }
    }
  });

  it('never issues a vague imperative anywhere in the library, on either platform', () => {
    for (const [code, definition] of Object.entries(RECOMMENDATION_LIBRARY)) {
      for (const platform of PLATFORMS) {
        const variant = definition.platforms[platform];
        const sentences = [
          ...variant.suggestedActions,
          ...variant.extraRequiredNextData,
          ...Object.values(variant.actionsByBusinessModel ?? {}).flat(),
          ...definition.requiredNextData.map((text) => resolvePlatformText(text, platform)),
        ];
        for (const sentence of sentences) {
          expect(VAGUE_IMPERATIVE.test(sentence), `${code}/${platform}: "${sentence}"`).toBe(false);
        }
      }
    }
  });

  /**
   * The crude backstop. A vague imperative is short by nature, so a floor on
   * length catches the shape of one even when the wording dodges the list
   * above. It is a smoke alarm, not the guarantee — the blocklist is.
   */
  it('writes every action and every data request as a full instruction', () => {
    for (const platform of PLATFORMS) {
      for (const recommendation of everyRecommendationFor(platform)) {
        for (const action of recommendation.suggestedActions) {
          expect(action.length, `${recommendation.code}: "${action}"`).toBeGreaterThan(40);
          expect(action.trim().split(/\s+/).length, `${recommendation.code}: "${action}"`).toBeGreaterThan(7);
        }
        for (const item of recommendation.requiredNextData ?? []) {
          expect(item.length, `${recommendation.code}: "${item}"`).toBeGreaterThan(40);
        }
      }
    }
  });
});
