import { describe, expect, it } from 'vitest';
import {
  ANALYSIS_STATES,
  ANALYSIS_STATE_LABELS,
  ANALYSIS_STATE_RULES,
  CONFIDENCE_DIMENSIONS,
  CONFIDENCE_METHODOLOGY,
  DIMENSION_STATES,
  MIN_OBSERVATIONS_FOR_TREND,
  STATE_THRESHOLDS,
  applicableMetrics,
  assessBenchmarkCoverage,
  assessConfidence,
  assessDataCompleteness,
  assessDataValidity,
  assessEvidenceConfidence,
  assessHistoricalConfidence,
  assessMetricCoverage,
  conditionHolds,
  evidenceLevelOf,
  dimensionOf,
  dimensionValues,
  requiredColumns,
  resolveAnalysisState,
  type AnalysisState,
  type ConfidenceDimensionId,
  type DimensionValues,
} from '../src/engines/confidence';
import { analyze } from '../src/engines/analyze';
import { parseReport, type ParsedReport } from '../src/engines/parse-report';
import { assessDifference } from '../src/benchmarks/comparison';
import { METRICS, type Platform } from '../src/config';
import type {
  BenchmarkComparison,
  BenchmarkConfidence,
  Confidence,
  ConfidenceAssessment,
  Finding,
  MetricKey,
} from '../src/contracts/audit';

/* ================================================================ *
 * Fixtures
 * ================================================================ */

/** Every column the analysis reads, every value readable. */
const COMPLETE_CSV = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Brand,50000,3000,1500.00,300,30000.00',
  'Generic,80000,4000,2600.00,320,32000.00',
].join('\n');

/** A real export with the conversion columns left out of the column picker. */
const NO_CONVERSIONS_CSV = [
  'Campaign,Impressions,Clicks,Cost',
  'Brand,40000,1600,1200.00',
  'Generic,60000,2000,2400.00',
].join('\n');

/** The thinnest file the parser will accept. */
const MINIMAL_CSV = ['Campaign,Impressions', 'Solo,5000'].join('\n');

/** Columns all present; the values in them are not numbers. */
const UNREADABLE_CSV = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Alpha,abc,def,ghi,jkl,mno',
  'Beta,1000,50,25.00,5,500.00',
].join('\n');

/** Clicks above impressions — an impossible relationship, not a bad account. */
const CONTRADICTORY_CSV = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Alpha,100,500,50.00,10,100.00',
  'Beta,1000,50,50.00,5,100.00',
].join('\n');

function parsed(csv: string): ParsedReport {
  return parseReport(csv);
}

function analysisFor(csv: string, platform: Platform = 'google_ads') {
  return analyze(parseReport(csv), platform);
}

function benchmarkFor(
  metric: MetricKey,
  actual: number,
  benchmark: number,
  confidence: BenchmarkConfidence = 'verified',
): BenchmarkComparison {
  const differencePct = ((actual - benchmark) / benchmark) * 100;
  return {
    available: true,
    metric,
    actual,
    benchmark,
    differencePct,
    assessment: assessDifference(metric, differencePct),
    precision: 'industry',
    matchedIndustry: 'dental',
    matchedCampaignType: null,
    currency: null,
    datasetVersion: 'test',
    source: {
      id: `src-${metric}`,
      name: `${confidence} source`,
      url: 'https://example.test',
      publishedAt: '2026-01-01',
      collectionPeriod: '2025',
      methodology: 'median of 10,000 campaigns',
      sampleSize: 10000,
      market: 'global_us',
      platform: 'google_ads',
      confidence,
    },
  };
}

function unavailableBenchmark(
  metric: MetricKey,
  reason: Extract<BenchmarkComparison, { available: false }>['reason'] = 'no_benchmark_for_market',
): BenchmarkComparison {
  return { available: false, metric, actual: null, reason };
}

function findingWith(code: string, confidence?: Confidence): Finding {
  return {
    code,
    title: code,
    severity: 'medium',
    explanation: 'test finding',
    affectedCampaigns: [],
    evidence: [],
    relatedRecommendations: [],
    limitations: [],
    ...(confidence ? { confidence } : {}),
  };
}

/** A dimension-value set with everything at its ceiling, for boundary work. */
function allComplete(overrides: Partial<DimensionValues> = {}): DimensionValues {
  return {
    data_completeness: 1,
    data_validity: 1,
    metric_coverage: 1,
    benchmark_coverage: 1,
    evidence_confidence: 1,
    historical_confidence: null,
    ...overrides,
  };
}

/* ================================================================ *
 * C1 — the framework refuses to collapse into one number
 * ================================================================ */

describe('the framework reports dimensions, never an index', () => {
  const report = assessConfidence({
    analysis: analysisFor(COMPLETE_CSV),
    comparisons: [],
    findings: [],
    platform: 'google_ads',
    report: parsed(COMPLETE_CSV),
  });

  it('carries all six dimensions, always, in the published order', () => {
    expect(report.dimensions.map((dimension) => dimension.dimension)).toEqual([...CONFIDENCE_DIMENSIONS]);
    expect(CONFIDENCE_DIMENSIONS).toHaveLength(6);
  });

  it('exposes no overall score, percentage or index anywhere in the payload', () => {
    // The whole point of the module. A single figure would be read as the
    // answer to all six questions, which is what `grade.coverage` became.
    const keys = Object.keys(report);
    for (const forbidden of ['overall', 'score', 'percentage', 'confidenceScore', 'total', 'index']) {
      expect(keys).not.toContain(forbidden);
    }
    const serialized = JSON.stringify(report);
    expect(serialized).not.toMatch(/"overall"|"confidenceScore"|"overallConfidence"/);
  });

  it('summarises only as a word from a closed, labelled set', () => {
    expect(ANALYSIS_STATES).toContain(report.state);
    expect(typeof report.stateLabel).toBe('string');
    for (const state of ANALYSIS_STATES) expect(ANALYSIS_STATE_LABELS[state].length).toBeGreaterThan(3);
  });

  it('publishes its methodology with the report', () => {
    expect(report.methodology).toBe(CONFIDENCE_METHODOLOGY);
    expect(report.methodology).toMatch(/never as one number/i);
  });

  it('gives every dimension a definition, an explanation and a legal state', () => {
    for (const dimension of report.dimensions) {
      // A ratio nobody can recompute is a number the reader has to trust. The
      // definition is what makes "68%" answerable as "68% of what".
      expect(dimension.definition.length).toBeGreaterThan(40);
      expect(dimension.explanation.length).toBeGreaterThan(40);
      expect(dimension.label.length).toBeGreaterThan(3);
      expect(DIMENSION_STATES).toContain(dimension.state);
      expect(Array.isArray(dimension.detail)).toBe(true);
      expect(Array.isArray(dimension.caveats)).toBe(true);
    }
  });

  it('keeps every value a share of its own two counts, or null', () => {
    for (const dimension of report.dimensions) {
      if (dimension.value === null) continue;
      expect(dimension.value).toBeGreaterThanOrEqual(0);
      expect(dimension.value).toBeLessThanOrEqual(1);
      // Four places, matching the precision the grade publishes coverage at.
      expect(Number(dimension.value.toFixed(4))).toBe(dimension.value);
    }
  });

  it('returns identical output for identical input', () => {
    const second = assessConfidence({
      analysis: analysisFor(COMPLETE_CSV),
      comparisons: [],
      findings: [],
      platform: 'google_ads',
      report: parsed(COMPLETE_CSV),
    });
    expect(JSON.stringify(second)).toBe(JSON.stringify(report));
  });
});

/* ================================================================ *
 * C2 — data completeness: COLUMNS, independently
 * ================================================================ */

describe('data completeness', () => {
  it('derives its required columns from the metric registry, not a second list', () => {
    const required = requiredColumns('google_ads');
    expect(required).toContain('campaign');
    for (const column of ['impressions', 'clicks', 'cost', 'conversions', 'conversionValue']) {
      expect(required).toContain(column);
    }
    // Nothing reads these, so their absence must not send a user re-exporting.
    for (const column of ['adSet', 'ad', 'reach', 'frequency']) expect(required).not.toContain(column);
  });

  it('is 1 when every column the analysis reads is present', () => {
    const dimension = assessDataCompleteness(parsed(COMPLETE_CSV), 'google_ads');
    expect(dimension.value).toBe(1);
    expect(dimension.state).toBe('complete');
    expect(dimension.detail).toEqual([]);
    expect(dimension.remedy).toBeNull();
  });

  it('counts the missing columns and names each one in the user’s words', () => {
    const dimension = assessDataCompleteness(parsed(NO_CONVERSIONS_CSV), 'google_ads');
    expect(dimension.counted).toBe(4);
    expect(dimension.applicable).toBe(6);
    expect(dimension.value).toBeCloseTo(0.6667, 4);
    expect(dimension.state).toBe('partial');
    expect(dimension.detail.join(' ')).toMatch(/conversions/);
    expect(dimension.detail.join(' ')).toMatch(/conversion value/);
    // The remedy is an export setting, which is the point of separating this
    // from every other dimension.
    expect(dimension.remedy).toMatch(/re-export/i);
  });

  it('says a missing column is not a result of zero', () => {
    const dimension = assessDataCompleteness(parsed(NO_CONVERSIONS_CSV), 'google_ads');
    expect(dimension.explanation).toMatch(/not a result of zero|never in the file/i);
  });

  it('is unmeasurable, not zero, when there is no file to inspect', () => {
    const dimension = assessDataCompleteness(null, 'google_ads');
    expect(dimension.value).toBeNull();
    expect(dimension.state).toBe('unmeasurable');
    expect(dimension.counted).toBe(0);
  });
});

/* ================================================================ *
 * C3 — data validity: VALUES, independently of columns
 * ================================================================ */

describe('data validity', () => {
  it('is 1 when every offered cell was read exactly as written', () => {
    const dimension = assessDataValidity(parsed(COMPLETE_CSV));
    expect(dimension.value).toBe(1);
    expect(dimension.state).toBe('complete');
    expect(dimension.breakdown.unreadable_cells).toBe(0);
    expect(dimension.breakdown.contradictory_cells).toBe(0);
  });

  it('counts unreadable cells against the cells the file offered', () => {
    const report = parsed(UNREADABLE_CSV);
    const dimension = assessDataValidity(report);
    // 2 rows × 5 numeric columns = 10 cells offered; row one held five
    // non-numbers.
    expect(dimension.applicable).toBe(10);
    expect(dimension.breakdown.rows).toBe(2);
    expect(dimension.breakdown.value_columns).toBe(5);
    expect(dimension.breakdown.unreadable_cells).toBeGreaterThan(0);
    expect(dimension.value).toBeLessThan(1);
    expect(dimension.state).toBe('partial');
    expect(dimension.remedy).toMatch(/re-export/i);
  });

  it('counts BOTH sides of an impossible relationship, because neither can be cleared', () => {
    const dimension = assessDataValidity(parsed(CONTRADICTORY_CSV));
    // One row where clicks exceed impressions implicates that row's clicks
    // AND impressions: the parser cannot say which of the two is wrong.
    expect(dimension.breakdown.contradictory_cells).toBe(2);
    expect(dimension.applicable).toBe(10);
    expect(dimension.value).toBe(0.8);
    expect(dimension.detail.join(' ')).toMatch(/more clicks than impressions/i);
  });

  it('does not count a correctly handled totals row against the data', () => {
    const withTotals = [
      'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
      'Brand,50000,3000,1500.00,300,30000.00',
      'Generic,80000,4000,2600.00,320,32000.00',
      'Total,130000,7000,4100.00,620,62000.00',
    ].join('\n');
    const report = parsed(withTotals);
    expect(report.issues.some((issue) => issue.code === 'totals_row_dropped')).toBe(true);
    // The parser removing a totals row is the parser working. Telling the user
    // their data is suspect for it would be a false alarm.
    expect(assessDataValidity(report).value).toBe(1);
  });

  it('is independent of completeness: a thin file can still be perfectly valid', () => {
    const report = parsed(NO_CONVERSIONS_CSV);
    expect(assessDataCompleteness(report, 'google_ads').value).toBeLessThan(1);
    expect(assessDataValidity(report).value).toBe(1);
  });

  it('reports a currency conflict as a caveat and refuses to call the file complete', () => {
    const conflicted = [
      'Campaign,Impressions,Clicks,Cost (USD),Conversions,Conversion value (PKR)',
      'Brand,50000,3000,1500.00,300,30000.00',
      'Generic,80000,4000,2600.00,320,32000.00',
    ].join('\n');
    const report = parsed(conflicted);
    expect(report.issues.map((issue) => issue.code)).toContain('currency_conflict');

    const dimension = assessDataValidity(report);
    // A conflict has no cell count, so it cannot move the ratio — and it must
    // still stop the dimension publishing itself as flawless.
    expect(dimension.value).toBe(1);
    expect(dimension.state).toBe('partial');
    expect(dimension.caveats.join(' ')).toMatch(/more than one currency/i);
    expect(dimension.explanation).toMatch(/as a group rather than one at a time/i);
  });

  it('is unmeasurable when there are no numeric columns to judge', () => {
    const dimension = assessDataValidity(parsed(MINIMAL_CSV));
    expect(dimension.state).not.toBe('none');
    expect(assessDataValidity(null).value).toBeNull();
    expect(assessDataValidity(null).state).toBe('unmeasurable');
  });
});

/* ================================================================ *
 * C4 — metric coverage: platform applicability is in the denominator
 * ================================================================ */

describe('metric coverage', () => {
  it('reads applicability off the metric registry for each platform', () => {
    for (const platform of ['google_ads', 'meta_ads'] as const) {
      const metrics = applicableMetrics(platform);
      expect(metrics.length).toBeGreaterThan(0);
      for (const metric of metrics) expect(METRICS).toContain(metric);
    }
  });

  it('never counts a metric that does not apply to the platform', () => {
    for (const platform of ['google_ads', 'meta_ads'] as const) {
      const dimension = assessMetricCoverage(analysisFor(COMPLETE_CSV, platform), platform, parsed(COMPLETE_CSV));
      // The denominator is applicability, not the full metric list. Today they
      // coincide; the assertion is that coverage follows the registry rather
      // than a hard-coded six.
      expect(dimension.applicable).toBe(applicableMetrics(platform).length);
    }
  });

  it('is 1 when every applicable metric came out of the file', () => {
    const dimension = assessMetricCoverage(analysisFor(COMPLETE_CSV), 'google_ads', parsed(COMPLETE_CSV));
    expect(dimension.value).toBe(1);
    expect(dimension.state).toBe('complete');
    expect(dimension.detail).toEqual([]);
  });

  it('names the column each uncalculable metric needed', () => {
    const dimension = assessMetricCoverage(analysisFor(NO_CONVERSIONS_CSV), 'google_ads', parsed(NO_CONVERSIONS_CSV));
    expect(dimension.counted).toBe(3);
    expect(dimension.applicable).toBe(6);
    expect(dimension.value).toBe(0.5);
    expect(dimension.detail.join(' ')).toMatch(/conversions column|conversion value/i);
    expect(dimension.detail).toHaveLength(3);
  });

  it('reports none, not unmeasurable, when the file could produce no metric at all', () => {
    const dimension = assessMetricCoverage(analysisFor(MINIMAL_CSV), 'google_ads', parsed(MINIMAL_CSV));
    expect(dimension.value).toBe(0);
    expect(dimension.state).toBe('none');
    // We asked the question and the answer was zero. That is not the same as
    // not being able to ask it.
    expect(dimension.applicable).toBeGreaterThan(0);
  });
});

/* ================================================================ *
 * C5 — benchmark coverage, and the Pakistan case
 * ================================================================ */

describe('benchmark coverage', () => {
  const analysis = analysisFor(COMPLETE_CSV);

  it('divides by the CALCULATED metrics, not by all of them', () => {
    const thin = analysisFor(NO_CONVERSIONS_CSV);
    const dimension = assessBenchmarkCoverage(thin, [], 'google_ads');
    // Three metrics came out of the file, so three is what could possibly
    // have had a benchmark. Counting the other three here would punish the
    // market twice for an export setting.
    expect(dimension.applicable).toBe(3);
    expect(assessMetricCoverage(thin, 'google_ads', parsed(NO_CONVERSIONS_CSV)).counted).toBe(3);
  });

  it('is 1 when every calculated metric matched a benchmark', () => {
    const comparisons = applicableMetrics('google_ads').map((metric) => benchmarkFor(metric, 2, 2));
    const dimension = assessBenchmarkCoverage(analysis, comparisons, 'google_ads', 'global_us');
    expect(dimension.value).toBe(1);
    expect(dimension.state).toBe('complete');
    expect(dimension.remedy).toBeNull();
  });

  it('separates verified from indicative, because only verified may move a grade', () => {
    const comparisons = [
      benchmarkFor('ctr', 2, 2, 'verified'),
      benchmarkFor('cpc', 2, 2, 'indicative'),
    ];
    const dimension = assessBenchmarkCoverage(analysis, comparisons, 'google_ads', 'global_us');
    expect(dimension.breakdown.matched).toBe(2);
    expect(dimension.breakdown.verified).toBe(1);
    expect(dimension.breakdown.indicative).toBe(1);
    expect(dimension.caveats.join(' ')).toMatch(/indicative/i);
  });

  it('explains each absence with the comparison engine’s own reason', () => {
    const comparisons = [unavailableBenchmark('ctr', 'currency_mismatch')];
    const dimension = assessBenchmarkCoverage(analysis, comparisons, 'google_ads', 'global_us');
    expect(dimension.detail.join(' ')).toMatch(/different currency/i);
  });

  /* ---- the case the whole module was written for ---------------- */

  describe('the Pakistan case: no benchmarks in a market whose metrics are all fine', () => {
    const report = parsed(COMPLETE_CSV);
    const confidence = assessConfidence({
      analysis,
      comparisons: applicableMetrics('google_ads').map((metric) => unavailableBenchmark(metric)),
      findings: [],
      platform: 'google_ads',
      report,
      market: 'pakistan',
    });

    const metricCoverage = dimensionOf(confidence, 'metric_coverage');
    const benchmarkCoverage = dimensionOf(confidence, 'benchmark_coverage');

    it('reports metric coverage high and benchmark coverage zero, as two separate numbers', () => {
      expect(metricCoverage.value).toBe(1);
      expect(metricCoverage.state).toBe('complete');
      expect(benchmarkCoverage.value).toBe(0);
      expect(benchmarkCoverage.state).toBe('none');
      // The two must never be the same figure. Collapsing them is exactly how
      // "55% coverage" came to mean four different things.
      expect(metricCoverage.value).not.toBe(benchmarkCoverage.value);
    });

    it('does not blame the user’s export, and offers no remedy that involves one', () => {
      expect(benchmarkCoverage.explanation).toMatch(/present and correct|not something your export can fix/i);
      expect(benchmarkCoverage.remedy).toMatch(/nothing in your export changes this/i);
    });

    it('prints the market’s own published reason for the gap', () => {
      expect(benchmarkCoverage.explanation).toMatch(/evidence bar|modeled aggregate|Pakistan/i);
    });

    it('resolves to benchmark_unavailable, not insufficient_data or partial', () => {
      expect(confidence.state).toBe('benchmark_unavailable');
      expect(confidence.stateRule).toBe('no_benchmarks_for_calculated_metrics');
      expect(confidence.stateExplanation).toMatch(/calculated normally/i);
    });

    it('never calls a benchmark gap a data problem', () => {
      expect(dimensionOf(confidence, 'data_completeness').value).toBe(1);
      expect(dimensionOf(confidence, 'data_validity').value).toBe(1);
    });
  });

  it('is unmeasurable, not zero, when no metric could be calculated to benchmark', () => {
    const dimension = assessBenchmarkCoverage(analysisFor(MINIMAL_CSV), [], 'google_ads', 'pakistan');
    expect(dimension.value).toBeNull();
    expect(dimension.state).toBe('unmeasurable');
    // Reporting 0% would blame the market for an export that produced nothing.
    expect(dimension.explanation).toMatch(/not a gap in the benchmark data/i);
  });
});

/* ================================================================ *
 * C6 — evidence confidence, and degrading gracefully without labels
 * ================================================================ */

describe('evidence confidence', () => {
  it('is unmeasurable when no findings were raised', () => {
    const dimension = assessEvidenceConfidence([]);
    expect(dimension.value).toBeNull();
    expect(dimension.state).toBe('unmeasurable');
    // An empty finding list is not a verdict of strong evidence.
    expect(dimension.explanation).toMatch(/not a verdict of strong evidence/i);
  });

  it('degrades to unmeasurable — not to zero, not to high — when no finding is labelled', () => {
    const dimension = assessEvidenceConfidence([findingWith('A'), findingWith('B')]);
    expect(dimension.value).toBeNull();
    expect(dimension.state).toBe('unmeasurable');
    expect(dimension.breakdown.unlabelled).toBe(2);
    expect(dimension.explanation).toMatch(/not a judgement that the evidence behind them is weak/i);
    // Rule: never assign arbitrary high confidence to an unlabelled heuristic.
    expect(dimension.value).not.toBe(1);
  });

  it('counts only findings recorded as high, with every level in the breakdown', () => {
    const dimension = assessEvidenceConfidence([
      findingWith('A', 'high'),
      findingWith('B', 'medium'),
      findingWith('C', 'low'),
      findingWith('D'),
    ]);
    expect(dimension.counted).toBe(1);
    expect(dimension.applicable).toBe(4);
    expect(dimension.value).toBe(0.25);
    expect(dimension.state).toBe('partial');
    expect(dimension.breakdown).toMatchObject({ high: 1, medium: 1, low: 1, unlabelled: 1 });
  });

  it('keeps an unlabelled finding in the denominator, so it cannot inflate the share', () => {
    const labelled = assessEvidenceConfidence([findingWith('A', 'high')]);
    const diluted = assessEvidenceConfidence([findingWith('A', 'high'), findingWith('B')]);
    expect(labelled.value).toBe(1);
    expect(diluted.value).toBe(0.5);
  });

  it('is complete only when every finding rests on high-confidence evidence', () => {
    const dimension = assessEvidenceConfidence([findingWith('A', 'high'), findingWith('B', 'high')]);
    expect(dimension.value).toBe(1);
    expect(dimension.state).toBe('complete');
    expect(dimension.remedy).toBeNull();
  });

  it('says a lower-confidence finding is not a wrong one', () => {
    const dimension = assessEvidenceConfidence([findingWith('A', 'medium'), findingWith('B', 'low')]);
    expect(dimension.value).toBe(0);
    expect(dimension.state).toBe('none');
    expect(dimension.explanation).toMatch(/not wrong/i);
    expect(dimension.detail.join(' ')).toMatch(/rule of thumb|medium-confidence/i);
  });
});

/* ================================================================ *
 * C7 — historical confidence: always reported, today always absent
 * ================================================================ */

describe('historical confidence', () => {
  it('is reported even though it is always unavailable from one snapshot', () => {
    const dimension = assessHistoricalConfidence();
    expect(dimension.value).toBeNull();
    expect(dimension.state).toBe('unmeasurable');
    expect(dimension.counted).toBe(1);
    expect(dimension.applicable).toBe(MIN_OBSERVATIONS_FOR_TREND);
  });

  it('says out loud that nothing here is a trend', () => {
    const dimension = assessHistoricalConfidence();
    expect(dimension.explanation).toMatch(/single snapshot/i);
    expect(dimension.explanation).toMatch(/rising or falling/i);
    expect(dimension.remedy).toMatch(/consecutive periods/i);
  });

  it('is a threshold, not a ratio — a third of a trend does not exist', () => {
    for (let observations = 1; observations < MIN_OBSERVATIONS_FOR_TREND; observations += 1) {
      expect(assessHistoricalConfidence(observations).value).toBeNull();
    }
    expect(assessHistoricalConfidence(MIN_OBSERVATIONS_FOR_TREND).value).toBe(1);
    expect(assessHistoricalConfidence(MIN_OBSERVATIONS_FOR_TREND).state).toBe('complete');
    expect(assessHistoricalConfidence(MIN_OBSERVATIONS_FOR_TREND + 10).state).toBe('complete');
  });

  it('appears in the report whatever else happened to the file', () => {
    for (const csv of [COMPLETE_CSV, NO_CONVERSIONS_CSV, MINIMAL_CSV, UNREADABLE_CSV]) {
      const confidence = assessConfidence({
        analysis: analysisFor(csv),
        comparisons: [],
        findings: [],
        platform: 'google_ads',
        report: parsed(csv),
      });
      // A dimension silently omitted reads as a dimension that was fine.
      expect(dimensionOf(confidence, 'historical_confidence').state).toBe('unmeasurable');
    }
  });

  it('never drives the overall state, or every report ever run would be identical', () => {
    for (const rule of ANALYSIS_STATE_RULES) {
      expect(rule.conditions.map((condition) => condition.dimension)).not.toContain('historical_confidence');
    }
  });
});

/* ================================================================ *
 * C8 — the state mapping, rule by rule and at every boundary
 * ================================================================ */

describe('the state mapping is a documented table', () => {
  it('ends with an unconditional catch-all, so a state is always produced', () => {
    const last = ANALYSIS_STATE_RULES[ANALYSIS_STATE_RULES.length - 1]!;
    expect(last.conditions).toEqual([]);
    expect(last.state).toBe('analysis_available');
  });

  it('gives every rule a unique id, a legal state and an explanation', () => {
    const ids = ANALYSIS_STATE_RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of ANALYSIS_STATE_RULES) {
      expect(ANALYSIS_STATES).toContain(rule.state);
      expect(rule.explanation.length).toBeGreaterThan(40);
      for (const condition of rule.conditions) {
        expect(CONFIDENCE_DIMENSIONS).toContain(condition.dimension);
        if (condition.test === 'unmeasurable') expect(condition.threshold).toBeUndefined();
        else expect(typeof condition.threshold).toBe('number');
      }
    }
  });

  it('reaches every state in the published set', () => {
    const reached = new Set(ANALYSIS_STATE_RULES.map((rule) => rule.state));
    for (const state of ANALYSIS_STATES) expect(reached).toContain(state);
  });

  it('refuses to read a null as "below the floor"', () => {
    // The whole rule-1 of the module, restated at the mapping layer: a
    // dimension we could not measure must not be scored as a failing one.
    expect(conditionHolds({ dimension: 'data_validity', test: 'below', threshold: 0.5 }, allComplete({ data_validity: null }))).toBe(false);
    expect(conditionHolds({ dimension: 'data_validity', test: 'at_least', threshold: 0 }, allComplete({ data_validity: null }))).toBe(false);
    expect(conditionHolds({ dimension: 'data_validity', test: 'unmeasurable' }, allComplete({ data_validity: null }))).toBe(true);
  });

  /* ---- boundaries, value by value ------------------------------ */

  it('turns invalid_input on exactly at the validity floor', () => {
    const floor = STATE_THRESHOLDS.minValidity;
    expect(resolveAnalysisState(allComplete({ data_validity: floor - 0.0001 })).state).toBe('invalid_input');
    expect(resolveAnalysisState(allComplete({ data_validity: floor })).state).not.toBe('invalid_input');
    expect(resolveAnalysisState(allComplete({ data_validity: 0 })).state).toBe('invalid_input');
  });

  it('turns insufficient_data on at the completeness floor', () => {
    const floor = STATE_THRESHOLDS.minCompleteness;
    const below = resolveAnalysisState(allComplete({ data_completeness: floor - 0.0001 }));
    expect(below.state).toBe('insufficient_data');
    expect(below.rule.id).toBe('completeness_below_floor');
    expect(resolveAnalysisState(allComplete({ data_completeness: floor })).state).not.toBe('insufficient_data');
  });

  it('turns insufficient_data on at the metric-coverage floor', () => {
    const floor = STATE_THRESHOLDS.minMetricCoverage;
    const below = resolveAnalysisState(allComplete({ metric_coverage: floor - 0.0001 }));
    expect(below.state).toBe('insufficient_data');
    expect(below.rule.id).toBe('metric_coverage_below_floor');
    expect(resolveAnalysisState(allComplete({ metric_coverage: floor })).state).not.toBe('insufficient_data');
  });

  it('turns benchmark_unavailable on at both of its edges at once', () => {
    const metric = STATE_THRESHOLDS.fullMetricCoverage;
    const benchmark = STATE_THRESHOLDS.minBenchmarkCoverage;

    const inside = resolveAnalysisState(allComplete({ metric_coverage: metric, benchmark_coverage: benchmark - 0.0001 }));
    expect(inside.state).toBe('benchmark_unavailable');
    expect(inside.rule.id).toBe('no_benchmarks_for_calculated_metrics');

    // One step down on metric coverage and it is a partial analysis instead:
    // the gap is no longer purely the market's.
    expect(
      resolveAnalysisState(allComplete({ metric_coverage: metric - 0.0001, benchmark_coverage: 0 })).state,
    ).toBe('partial_analysis');

    // One step up on benchmark coverage and there IS a comparison layer.
    expect(
      resolveAnalysisState(allComplete({ metric_coverage: metric, benchmark_coverage: benchmark })).state,
    ).toBe('partial_analysis');
  });

  it('calls anything short of complete a partial analysis, by the rule that applies', () => {
    const cases: { values: DimensionValues; rule: string }[] = [
      { values: allComplete({ metric_coverage: 0.9 }), rule: 'metric_coverage_incomplete' },
      { values: allComplete({ benchmark_coverage: 0.9 }), rule: 'benchmark_coverage_incomplete' },
      { values: allComplete({ data_validity: 0.9 }), rule: 'validity_imperfect' },
      { values: allComplete({ data_completeness: 0.9 }), rule: 'completeness_imperfect' },
    ];
    for (const { values, rule } of cases) {
      const resolved = resolveAnalysisState(values);
      expect(resolved.state).toBe('partial_analysis');
      expect(resolved.rule.id).toBe(rule);
    }
  });

  it('calls everything complete analysis_available, including with no history', () => {
    const resolved = resolveAnalysisState(allComplete());
    expect(resolved.state).toBe('analysis_available');
    expect(resolved.rule.id).toBe('all_dimensions_complete');
    // Historical confidence is null on every report ever produced, and it must
    // not stop a full analysis being called one.
    expect(allComplete().historical_confidence).toBeNull();
  });

  it('is unaffected by evidence confidence, which never gates the state', () => {
    for (const evidence of [null, 0, 0.5, 1]) {
      expect(resolveAnalysisState(allComplete({ evidence_confidence: evidence })).state).toBe('analysis_available');
    }
  });

  it('applies the documented precedence when several problems hold at once', () => {
    const everything: DimensionValues = {
      data_completeness: 0.1,
      data_validity: 0.1,
      metric_coverage: 0.1,
      benchmark_coverage: 0,
      evidence_confidence: 0,
      historical_confidence: null,
    };
    // invalid_input first: there is no point reporting what is missing from a
    // file whose values cannot be read.
    expect(resolveAnalysisState(everything).state).toBe('invalid_input');
    expect(resolveAnalysisState({ ...everything, data_validity: 1 }).state).toBe('insufficient_data');
  });

  it('reads values off a built dimension set without re-deriving them', () => {
    const confidence = assessConfidence({
      analysis: analysisFor(COMPLETE_CSV),
      comparisons: [],
      findings: [],
      platform: 'google_ads',
      report: parsed(COMPLETE_CSV),
    });
    const values = dimensionValues(confidence.dimensions);
    for (const dimension of confidence.dimensions) {
      expect(values[dimension.dimension as ConfidenceDimensionId]).toBe(dimension.value);
    }
    expect(resolveAnalysisState(values).state).toBe(confidence.state as AnalysisState);
  });
});

/* ================================================================ *
 * C9 — the four remedies the old single number could not tell apart
 * ================================================================ */

describe('the four causes are reported apart, with four different remedies', () => {
  const cases = [
    { name: 'a missing column', csv: NO_CONVERSIONS_CSV, dimension: 'data_completeness' as const },
    { name: 'unreadable values', csv: UNREADABLE_CSV, dimension: 'data_validity' as const },
  ];

  it.each(cases)('$name lands on $dimension and leaves the others alone', ({ csv, dimension }) => {
    const confidence = assessConfidence({
      analysis: analysisFor(csv),
      comparisons: [],
      findings: [],
      platform: 'google_ads',
      report: parsed(csv),
    });
    expect(dimensionOf(confidence, dimension).value).toBeLessThan(1);
  });

  it('keeps a missing column off the validity dimension and vice versa', () => {
    // These two were the first pair the single coverage figure conflated: one
    // is an export setting, the other is a formatting problem in the file.
    expect(assessDataValidity(parsed(NO_CONVERSIONS_CSV)).value).toBe(1);
    expect(assessDataCompleteness(parsed(UNREADABLE_CSV), 'google_ads').value).toBe(1);
  });

  it('keeps a benchmark gap off every data dimension', () => {
    const confidence = assessConfidence({
      analysis: analysisFor(COMPLETE_CSV),
      comparisons: applicableMetrics('google_ads').map((metric) => unavailableBenchmark(metric)),
      findings: [findingWith('A', 'high')],
      platform: 'google_ads',
      report: parsed(COMPLETE_CSV),
      market: 'pakistan',
    });
    expect(dimensionOf(confidence, 'data_completeness').value).toBe(1);
    expect(dimensionOf(confidence, 'data_validity').value).toBe(1);
    expect(dimensionOf(confidence, 'metric_coverage').value).toBe(1);
    expect(dimensionOf(confidence, 'evidence_confidence').value).toBe(1);
    expect(dimensionOf(confidence, 'benchmark_coverage').value).toBe(0);
  });

  it('gives each dimension a remedy that matches its own cause', () => {
    const missingColumn = assessDataCompleteness(parsed(NO_CONVERSIONS_CSV), 'google_ads');
    const unreadable = assessDataValidity(parsed(UNREADABLE_CSV));
    const noBenchmark = assessBenchmarkCoverage(analysisFor(COMPLETE_CSV), [], 'google_ads', 'pakistan');
    const noHistory = assessHistoricalConfidence();

    expect(missingColumn.remedy).toMatch(/added to the selected columns/i);
    expect(unreadable.remedy).toMatch(/plain numbers/i);
    expect(noBenchmark.remedy).toMatch(/nothing in your export/i);
    expect(noHistory.remedy).toMatch(/consecutive periods/i);

    // Four causes, four different sentences. The old single figure gave one.
    const remedies = [missingColumn.remedy, unreadable.remedy, noBenchmark.remedy, noHistory.remedy];
    expect(new Set(remedies).size).toBe(4);
  });
});

/* ================================================================ *
 * C10 — graceful degradation when inputs are absent entirely
 * ================================================================ */

describe('graceful degradation', () => {
  it('builds a full report with no parse, no comparisons and no findings', () => {
    const confidence = assessConfidence({
      analysis: analysisFor(COMPLETE_CSV),
      comparisons: [],
      findings: [],
      platform: 'google_ads',
    });
    expect(confidence.dimensions).toHaveLength(6);
    // Everything that depended on the file is unmeasurable, not zero.
    expect(dimensionOf(confidence, 'data_completeness').value).toBeNull();
    expect(dimensionOf(confidence, 'data_validity').value).toBeNull();
    // Everything that did not still works.
    expect(dimensionOf(confidence, 'metric_coverage').value).toBe(1);
  });

  it('never throws on any shape of file the parser accepts', () => {
    for (const csv of [COMPLETE_CSV, NO_CONVERSIONS_CSV, MINIMAL_CSV, UNREADABLE_CSV, CONTRADICTORY_CSV]) {
      for (const platform of ['google_ads', 'meta_ads'] as const) {
        expect(() =>
          assessConfidence({
            analysis: analysisFor(csv, platform),
            comparisons: [],
            findings: [findingWith('A')],
            platform,
            report: parsed(csv),
          }),
        ).not.toThrow();
      }
    }
  });
});

/* ================================================================ *
 * C6b — evidence confidence under the three-dimension split
 * ================================================================ *
 * `Finding.confidence` now means EVIDENCE STRENGTH and nothing else, with the
 * benchmark and causal judgements beside it on `confidenceBasis`. The report
 * that prompted the split said "0 of 7 findings rest on high-confidence
 * evidence" about an account where every finding was exact arithmetic on
 * complete data — the sums were certain, and the thing in doubt was whether
 * the threshold and the cause were right.
 *
 * This dimension is named for evidence, so it reads evidence. The tests below
 * hold it to that.
 * ================================================================ */

/** A finding carrying the full three-dimension basis. */
function findingWithBasis(
  code: string,
  basis: Partial<ConfidenceAssessment> & Pick<ConfidenceAssessment, 'evidence'>,
  confidence: Confidence = 'high',
): Finding {
  return {
    ...findingWith(code, confidence),
    confidenceBasis: {
      benchmark: 'not_applicable',
      causal: 'low',
      evidenceReason: 'read off the file',
      benchmarkReason: 'internal comparison; no benchmark involved',
      causalReason: 'the file cannot show why',
      ...basis,
    },
  } as Finding;
}

describe('evidence confidence reads evidence strength alone', () => {
  it('does NOT count a strong arithmetic finding with no benchmark as weak evidence', () => {
    // The exact case that broke the old single value: the observation is a
    // division on complete data, there is no published figure in this market
    // to compare it against, and the cause is genuinely unknown. Evidence is
    // high and must stay high.
    const dimension = assessEvidenceConfidence([
      findingWithBasis('SPEND_NO_CONVERSIONS', {
        evidence: 'high',
        benchmark: 'not_applicable',
        causal: 'low',
      }),
      findingWithBasis('ZERO_CLICKS', {
        evidence: 'high',
        benchmark: 'insufficient_data',
        causal: 'insufficient_data',
      }),
    ]);

    expect(dimension.counted).toBe(2);
    expect(dimension.applicable).toBe(2);
    expect(dimension.value).toBe(1);
    expect(dimension.state).toBe('complete');
    expect(dimension.breakdown.high).toBe(2);
    expect(dimension.breakdown.low).toBe(0);
    // A missing benchmark and an unknown cause did not cost the finding anything.
    expect(dimension.remedy).toBeNull();
  });

  it('says out loud that an internal comparison is not weak evidence', () => {
    const dimension = assessEvidenceConfidence([
      findingWithBasis('A', { evidence: 'high', benchmark: 'not_applicable' }),
      findingWithBasis('B', { evidence: 'medium', benchmark: 'not_applicable' }, 'medium'),
    ]);
    expect(dimension.breakdown.no_benchmark_involved).toBe(2);
    expect(dimension.detail.join(' ')).toMatch(/not on how well the data supports them/i);
  });

  it('prefers confidenceBasis.evidence over the bare level when the two are recorded', () => {
    // `confidence` is defined as `confidenceBasis.evidence`; where a rule has
    // been retrofitted and the two disagree, the explicit dimension wins.
    const dimension = assessEvidenceConfidence([
      findingWithBasis('A', { evidence: 'high' }, 'low'),
      findingWithBasis('B', { evidence: 'low' }, 'high'),
    ]);
    expect(dimension.breakdown.high).toBe(1);
    expect(dimension.breakdown.low).toBe(1);
    expect(dimension.value).toBe(0.5);
  });

  it('degrades gracefully when confidenceBasis is absent, reading the level it does have', () => {
    const withBasis = assessEvidenceConfidence([findingWithBasis('A', { evidence: 'high' })]);
    const withoutBasis = assessEvidenceConfidence([findingWith('A', 'high')]);

    expect(withoutBasis.value).toBe(withBasis.value);
    expect(withoutBasis.state).toBe(withBasis.state);
    expect(withoutBasis.breakdown.high).toBe(1);
    // The only difference is the sub-count saying how many carry the basis.
    expect(withoutBasis.breakdown.three_dimensional).toBe(0);
    expect(withBasis.breakdown.three_dimensional).toBe(1);
  });

  it('reads the benchmark and causal dimensions as information, never as a deduction', () => {
    const strong = assessEvidenceConfidence([
      findingWithBasis('A', { evidence: 'high', benchmark: 'high', causal: 'high' }),
    ]);
    const unbenchmarked = assessEvidenceConfidence([
      findingWithBasis('B', { evidence: 'high', benchmark: 'insufficient_data', causal: 'insufficient_data' }),
    ]);
    expect(unbenchmarked.value).toBe(strong.value);
    expect(unbenchmarked.counted).toBe(strong.counted);
  });

  it('counts a recorded insufficient_data as labelled, in the denominator and out of the numerator', () => {
    const dimension = assessEvidenceConfidence([
      findingWithBasis('A', { evidence: 'high' }),
      findingWithBasis('B', { evidence: 'insufficient_data' }),
    ]);
    expect(dimension.value).toBe(0.5);
    expect(dimension.breakdown.insufficient_data).toBe(1);
    expect(dimension.state).toBe('partial');
    expect(dimension.detail.join(' ')).toMatch(/not having enough data behind the observation itself/i);
  });

  it('still degrades to unmeasurable when nothing carries a level in either place', () => {
    const dimension = assessEvidenceConfidence([findingWith('A'), findingWith('B')]);
    expect(dimension.value).toBeNull();
    expect(dimension.state).toBe('unmeasurable');
    expect(dimension.breakdown.three_dimensional).toBe(0);
  });

  it('publishes a definition that says it is evidence alone', () => {
    const dimension = assessEvidenceConfidence([findingWith('A', 'high')]);
    expect(dimension.definition).toMatch(/evidence strength alone/i);
    expect(dimension.definition).toMatch(/neither of them lowers this number/i);
  });

  it('exposes the per-finding reading as a pure function, so a rule can be checked against it', () => {
    expect(evidenceLevelOf(findingWith('A', 'high'))).toBe('high');
    expect(evidenceLevelOf(findingWith('A'))).toBe('unlabelled');
    expect(evidenceLevelOf(findingWithBasis('A', { evidence: 'insufficient_data' }))).toBe('insufficient_data');
    expect(evidenceLevelOf(findingWithBasis('A', { evidence: 'medium' }, 'high'))).toBe('medium');
  });
});
