import { describe, expect, it } from 'vitest';
import {
  BENCHMARK_BANDS,
  BENCHMARK_PARITY_SCORE,
  CONCENTRATION_BAND_START_PCT,
  DEFAULT_WEIGHTS,
  LETTER_BANDS,
  MIN_COVERAGE_FOR_SCORE,
  NON_CONVERTING_SPEND_BANDS,
  SCORING_CONFIDENCES,
  SCORING_MODEL,
  SPEND_CONCENTRATION_BANDS,
  TRACKING_COVERAGE_BANDS,
  CONTRIBUTION_SUM_TOLERANCE,
  buildGradeBreakdown,
  gradeCsvPerformance,
  gradeWithConfidence,
  letterFor,
  scoreFromBands,
  type CategoryContribution,
  type GradeBreakdown,
  type ScoreBand,
} from '../src/engines/grading';
import { assessConfidence, dimensionOf } from '../src/engines/confidence';
import { analyze } from '../src/engines/analyze';
import { parseReport } from '../src/engines/parse-report';
import { assessDifference } from '../src/benchmarks/comparison';
import { DETECTION_THRESHOLDS } from '../src/engines/detection';
import {
  GRADE_CATEGORIES,
  type BenchmarkComparison,
  type BenchmarkConfidence,
  type CsvPerformanceGrade,
  type GradeCategory,
  type MetricKey,
} from '../src/contracts/audit';

/* ================================================================ *
 * Fixtures
 * ================================================================ */

/**
 * A benchmark comparison as the benchmark engine would emit one.
 *
 * `assessment` comes from the real direction logic rather than being asserted
 * by hand, because a fixture that decides for itself whether a cheap cost per
 * click is "better" would test the grader against a world that does not exist.
 */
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
      id: `src-${metric}-${confidence}`,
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

function gradeFor(
  csv: string,
  comparisons: BenchmarkComparison[] = [],
  platform: 'google_ads' | 'meta_ads' = 'google_ads',
): CsvPerformanceGrade & { breakdown: GradeBreakdown } {
  return gradeCsvPerformance({ analysis: analyze(parseReport(csv), platform), findings: [], comparisons, platform });
}

function categoryOf(grade: CsvPerformanceGrade, category: GradeCategory) {
  const found = grade.categories.find((entry) => entry.category === category);
  if (!found) throw new Error(`no category ${category} in grade`);
  return found;
}

/** Good rates, efficient cost, spend spread over four campaigns, full tracking. */
const STRONG_CSV = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Brand Search,50000,3000,1500.00,300,30000.00',
  'Generic Search,80000,4000,2600.00,320,32000.00',
  'Shopping,60000,2500,1900.00,200,21000.00',
  'Remarketing,40000,1500,1000.00,130,13000.00',
].join('\n');

/** CTR 4.78%, conversion rate 8.64%, CPA 7.37. */
const STRONG_BENCHMARKS = [
  benchmarkFor('ctr', 4.7826, 3.5),
  benchmarkFor('conversionRate', 8.6364, 6.0),
  benchmarkFor('cpa', 7.3684, 12.0),
];

/** Everything sitting on its benchmark, with spend just over the concentration line. */
const AVERAGE_CSV = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Brand,40000,1600,1200.00,60,6000.00',
  'Generic,60000,2000,2400.00,55,5500.00',
  'Display,100000,1400,900.00,15,1500.00',
].join('\n');

const AVERAGE_BENCHMARKS = [
  benchmarkFor('ctr', 2.5, 2.5),
  benchmarkFor('conversionRate', 2.6, 2.6),
  benchmarkFor('cpa', 34.6154, 35.0),
];

/** Genuinely poor performance, nothing missing from the file. */
const WEAK_CSV = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Generic Broad,500000,2500,6000.00,5,250.00',
  'Display,900000,1800,2500.00,1,40.00',
  'Catch-all,200000,700,1500.00,0,0.00',
].join('\n');

/** CTR 0.31%, conversion rate 0.12%, CPA 1666.67. */
const WEAK_BENCHMARKS = [
  benchmarkFor('ctr', 0.3125, 3.5),
  benchmarkFor('conversionRate', 0.12, 3.0),
  benchmarkFor('cpa', 1666.67, 60.0),
];

/** A real export with the conversions column left out of the column picker. */
const INCOMPLETE_CSV = [
  'Campaign,Impressions,Clicks,Cost',
  'Brand,40000,1600,1200.00',
  'Generic,60000,2000,2400.00',
].join('\n');

/** The thinnest file the parser will accept. */
const MINIMAL_CSV = ['Campaign,Impressions', 'Solo,5000'].join('\n');

/** Negative figures and cells that are not numbers at all. */
const INVALID_CSV = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Alpha,-500,abc,-120.00,0,0.00',
  'Beta,1000,n/a,-50.00,2,100.00',
].join('\n');

/** The fixture the whole product is regression-tested against. */
const REGRESSION_CSV = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Generic,7000,100,400.00,0,0.00',
  'Brand,10888,476,245.12,8,993.48',
].join('\n');

const FIXTURES: { name: string; csv: string; comparisons: BenchmarkComparison[] }[] = [
  { name: 'strong', csv: STRONG_CSV, comparisons: STRONG_BENCHMARKS },
  { name: 'average', csv: AVERAGE_CSV, comparisons: AVERAGE_BENCHMARKS },
  { name: 'weak', csv: WEAK_CSV, comparisons: WEAK_BENCHMARKS },
  { name: 'weak without benchmarks', csv: WEAK_CSV, comparisons: [] },
  { name: 'incomplete', csv: INCOMPLETE_CSV, comparisons: [] },
  { name: 'minimal', csv: MINIMAL_CSV, comparisons: [] },
  { name: 'invalid', csv: INVALID_CSV, comparisons: [] },
  { name: 'regression', csv: REGRESSION_CSV, comparisons: [] },
];

/* ================================================================ *
 * G1 — the model is published, not buried in code
 * ================================================================ */

describe('the scoring model is inspectable data', () => {
  it('covers every grade category exactly once', () => {
    expect(SCORING_MODEL.map((definition) => definition.category)).toEqual([...GRADE_CATEGORIES]);
  });

  it('publishes weights that sum to 100 and match DEFAULT_WEIGHTS', () => {
    const total = SCORING_MODEL.reduce((sum, definition) => sum + definition.weight, 0);
    expect(total).toBe(100);
    for (const definition of SCORING_MODEL) {
      expect(DEFAULT_WEIGHTS[definition.category]).toBe(definition.weight);
    }
  });

  it('states, for every category, what feeds it and what happens when that is missing', () => {
    for (const definition of SCORING_MODEL) {
      // A model a reader cannot follow cannot be checked by the person it
      // describes, which is the whole point of publishing it.
      expect(definition.label.length).toBeGreaterThan(3);
      expect(definition.missingNote.length).toBeGreaterThan(40);
      expect(['unavailable', 'absence_is_the_measurement']).toContain(definition.missing);
      expect(definition.basisOrder.length).toBeGreaterThan(0);

      const scorable = definition.benchmarkBands !== null || definition.internalBands !== null;
      expect(scorable).toBe(true);
      if (definition.internalBands) expect(definition.internalInput).toBeTruthy();
      if (definition.basisOrder.includes('benchmark')) {
        expect(definition.benchmarkMetrics.length).toBeGreaterThan(0);
        expect(definition.benchmarkBands).not.toBeNull();
      }
    }
  });

  it('names exactly one category as the documented exception to missing-is-null', () => {
    const exceptions = SCORING_MODEL.filter((definition) => definition.missing === 'absence_is_the_measurement');
    expect(exceptions.map((definition) => definition.category)).toEqual(['tracking_coverage']);
  });

  it('starts the spend-concentration deduction where the detector flags concentration', () => {
    // Two copies of 0.5 lived in two engines. Either could have been retuned
    // alone, producing a report that deducts points for a concentration it
    // never flagged, or flags one it never deducted for.
    expect(CONCENTRATION_BAND_START_PCT).toBe(DETECTION_THRESHOLDS.spendConcentrationShare * 100);
  });

  it('publishes the letter scale as data', () => {
    expect(LETTER_BANDS.map((band) => band.letter)).toEqual(['A', 'B', 'C', 'D', 'F']);
    expect(letterFor(100)).toBe('A');
    expect(letterFor(90)).toBe('A');
    expect(letterFor(89)).toBe('B');
    expect(letterFor(70)).toBe('C');
    expect(letterFor(60)).toBe('D');
    expect(letterFor(59)).toBe('F');
    expect(letterFor(0)).toBe('F');
  });
});

/* ================================================================ *
 * G6 — bands are a documented function, testable at every edge
 * ================================================================ */

const BAND_TABLES: { name: string; bands: readonly ScoreBand[] }[] = [
  { name: 'benchmark', bands: BENCHMARK_BANDS },
  { name: 'non-converting spend', bands: NON_CONVERTING_SPEND_BANDS },
  { name: 'spend concentration', bands: SPEND_CONCENTRATION_BANDS },
  { name: 'tracking coverage', bands: TRACKING_COVERAGE_BANDS },
];

describe.each(BAND_TABLES)('$name bands', ({ bands }) => {
  it('stays inside 0-100 at every declared edge', () => {
    for (const band of bands) {
      expect(band.scoreAtFrom).toBeGreaterThanOrEqual(0);
      expect(band.scoreAtFrom).toBeLessThanOrEqual(100);
      expect(band.scoreAtTo).toBeGreaterThanOrEqual(0);
      expect(band.scoreAtTo).toBeLessThanOrEqual(100);
    }
  });

  it('is ordered and never overlaps', () => {
    for (let index = 1; index < bands.length; index += 1) {
      expect(bands[index]!.from).toBeGreaterThanOrEqual(bands[index - 1]!.to);
    }
  });

  it('meets at shared edges, so a value on a seam scores the same either way', () => {
    for (let index = 1; index < bands.length; index += 1) {
      const previous = bands[index - 1]!;
      const next = bands[index]!;
      if (previous.to === next.from) expect(previous.scoreAtTo).toBe(next.scoreAtFrom);
    }
  });

  it('keeps every sloped band finite, because there is no slope across infinity', () => {
    for (const band of bands) {
      if (band.scoreAtFrom === band.scoreAtTo) continue;
      expect(Number.isFinite(band.from)).toBe(true);
      expect(Number.isFinite(band.to)).toBe(true);
    }
  });

  it('returns each band edge its declared score', () => {
    for (const band of bands) {
      // An infinite edge is the shape of the table, never a value a metric can
      // take, so it is only meaningful as a direction — tested below.
      if (Number.isFinite(band.from)) expect(scoreFromBands(bands, band.from)).toBe(Math.round(band.scoreAtFrom));
      if (Number.isFinite(band.to)) expect(scoreFromBands(bands, band.to)).toBe(Math.round(band.scoreAtTo));
    }
  });

  it('refuses a missing or unreadable input rather than scoring it zero', () => {
    expect(scoreFromBands(bands, null)).toBeNull();
    expect(scoreFromBands(bands, Number.NaN)).toBeNull();
    // An infinite input is a division that went wrong upstream, not a reading.
    expect(scoreFromBands(bands, Number.POSITIVE_INFINITY)).toBeNull();
    expect(scoreFromBands(bands, Number.NEGATIVE_INFINITY)).toBeNull();
  });
});

describe('band boundaries, value by value', () => {
  it('scores benchmark advantage on the published curve', () => {
    expect(scoreFromBands(BENCHMARK_BANDS, 0)).toBe(BENCHMARK_PARITY_SCORE);
    expect(scoreFromBands(BENCHMARK_BANDS, -105)).toBe(0);
    expect(scoreFromBands(BENCHMARK_BANDS, -52.5)).toBe(35);
    expect(scoreFromBands(BENCHMARK_BANDS, 30)).toBe(85);
    expect(scoreFromBands(BENCHMARK_BANDS, 60)).toBe(100);
    // Clamped at both ends, never extrapolated past the table.
    expect(scoreFromBands(BENCHMARK_BANDS, -5000)).toBe(0);
    expect(scoreFromBands(BENCHMARK_BANDS, 5000)).toBe(100);
  });

  it('scores non-converting spend as a straight line from all to none', () => {
    expect(scoreFromBands(NON_CONVERTING_SPEND_BANDS, 0)).toBe(100);
    expect(scoreFromBands(NON_CONVERTING_SPEND_BANDS, 25)).toBe(75);
    expect(scoreFromBands(NON_CONVERTING_SPEND_BANDS, 50)).toBe(50);
    expect(scoreFromBands(NON_CONVERTING_SPEND_BANDS, 75)).toBe(25);
    expect(scoreFromBands(NON_CONVERTING_SPEND_BANDS, 100)).toBe(0);
  });

  it('deducts for spend concentration only past the published start', () => {
    expect(scoreFromBands(SPEND_CONCENTRATION_BANDS, 0)).toBe(100);
    expect(scoreFromBands(SPEND_CONCENTRATION_BANDS, CONCENTRATION_BAND_START_PCT)).toBe(100);
    expect(scoreFromBands(SPEND_CONCENTRATION_BANDS, 75)).toBe(60);
    // A one-campaign-dominated account floors at 20, not 0: concentrating
    // spend is a structural choice, not a failed result.
    expect(scoreFromBands(SPEND_CONCENTRATION_BANDS, 100)).toBe(20);
  });

  it('scores tracking coverage by how many outcome columns exist', () => {
    expect(scoreFromBands(TRACKING_COVERAGE_BANDS, 0)).toBe(0);
    expect(scoreFromBands(TRACKING_COVERAGE_BANDS, 1)).toBe(60);
    expect(scoreFromBands(TRACKING_COVERAGE_BANDS, 2)).toBe(100);
  });
});

/* ================================================================ *
 * Account archetypes
 * ================================================================ */

describe('a strong account', () => {
  const grade = gradeFor(STRONG_CSV, STRONG_BENCHMARKS);

  it('scores high on full coverage', () => {
    expect(grade.coverage).toBe(1);
    expect(grade.score).not.toBeNull();
    expect(grade.score!).toBeGreaterThanOrEqual(85);
    expect(['A', 'B']).toContain(grade.letter);
  });

  it('scores every category, with benchmarks where benchmarks exist', () => {
    for (const category of grade.categories) expect(category.score).not.toBeNull();
    expect(categoryOf(grade, 'click_engagement').basis).toBe('benchmark');
    expect(categoryOf(grade, 'conversion_performance').basis).toBe('benchmark');
    expect(categoryOf(grade, 'cost_efficiency').basis).toBe('benchmark');
    expect(categoryOf(grade, 'spend_distribution').score).toBe(100);
    expect(categoryOf(grade, 'tracking_coverage').score).toBe(100);
  });
});

describe('an average account', () => {
  const grade = gradeFor(AVERAGE_CSV, AVERAGE_BENCHMARKS);

  it('lands in the middle on full coverage', () => {
    expect(grade.coverage).toBe(1);
    expect(grade.score!).toBeGreaterThanOrEqual(65);
    expect(grade.score!).toBeLessThanOrEqual(85);
  });

  it('gives a metric sitting on its benchmark the published parity score', () => {
    expect(categoryOf(grade, 'click_engagement').score).toBe(BENCHMARK_PARITY_SCORE);
    expect(categoryOf(grade, 'conversion_performance').score).toBe(BENCHMARK_PARITY_SCORE);
    expect(categoryOf(grade, 'cost_efficiency').score).toBe(BENCHMARK_PARITY_SCORE);
  });
});

describe('a weak account with complete data', () => {
  const grade = gradeFor(WEAK_CSV, WEAK_BENCHMARKS);

  it('scores low on FULL coverage — a bad grade has to be earned', () => {
    // The point of the whole file: a low grade must come from real
    // performance, never from a thin export.
    expect(grade.coverage).toBe(1);
    expect(grade.score!).toBeLessThan(45);
    expect(grade.letter).toBe('F');
  });

  it('puts the low scores on the categories that actually performed badly', () => {
    expect(categoryOf(grade, 'click_engagement').score!).toBeLessThan(20);
    expect(categoryOf(grade, 'conversion_performance').score!).toBeLessThan(20);
    expect(categoryOf(grade, 'cost_efficiency').score).toBe(0);
    // Tracking is genuinely fine here, and the grade says so.
    expect(categoryOf(grade, 'tracking_coverage').score).toBe(100);
  });

  it('cannot reach those low scores without verified benchmarks, and says so through coverage', () => {
    // Honest consequence of rule 2: with no outside figure, the file cannot
    // show that a 0.31% CTR is poor, so the category is unscored rather than
    // guessed — and coverage drops to report exactly that.
    const unbenchmarked = gradeFor(WEAK_CSV, []);
    expect(unbenchmarked.coverage).toBeCloseTo(0.55, 10);
    expect(categoryOf(unbenchmarked, 'click_engagement').score).toBeNull();
    expect(categoryOf(unbenchmarked, 'cost_efficiency').score).toBeNull();
  });
});

/* ================================================================ *
 * G2 — missing data never becomes a zero
 * ================================================================ */

describe('an incomplete export (no conversions column)', () => {
  const grade = gradeFor(INCOMPLETE_CSV, []);

  it('scores nothing zero for the metric the file does not contain', () => {
    for (const category of ['conversion_performance', 'cost_efficiency'] as const) {
      expect(categoryOf(grade, category).score).toBeNull();
      expect(categoryOf(grade, category).basis).toBe('unavailable');
    }
  });

  it('drops coverage and withholds the headline grade', () => {
    expect(grade.coverage).toBeLessThan(MIN_COVERAGE_FOR_SCORE);
    expect(grade.score).toBeNull();
    expect(grade.letter).toBeNull();
    expect(grade.scopeNote).toMatch(/No overall grade is shown/);
  });

  it('still scores what the file does support', () => {
    expect(categoryOf(grade, 'spend_distribution').score).not.toBeNull();
  });

  it('removes an unavailable weight from the denominator entirely', () => {
    const scored = grade.categories.filter((category) => category.score !== null);
    const scoredWeight = scored.reduce((sum, category) => sum + category.weight, 0);
    expect(grade.coverage).toBeCloseTo(scoredWeight / 100, 10);
    // An unavailable category must not be in the divisor. If it were, every
    // grade from a partial export would be pulled towards zero.
    expect(scoredWeight).toBeLessThan(100);
  });
});

describe('a minimal export (campaign and impressions only)', () => {
  const grade = gradeFor(MINIMAL_CSV, []);

  it('publishes no headline grade', () => {
    expect(grade.score).toBeNull();
    expect(grade.letter).toBeNull();
  });

  it('explains the absence in plain words, including the floor it did not reach', () => {
    expect(grade.scopeNote).toMatch(/No overall grade is shown/);
    expect(grade.scopeNote).toMatch(/15% of the grade's weight/);
    expect(grade.scopeNote).toMatch(/at least 40%/);
  });

  it('scores no performance category at all', () => {
    for (const category of ['click_engagement', 'conversion_performance', 'cost_efficiency', 'spend_distribution'] as const) {
      expect(categoryOf(grade, category).score).toBeNull();
    }
  });

  it('still reports the absence of tracking, which is the documented exception', () => {
    // Not a metric the file failed to carry — the file's own shape, which is
    // always readable. Hiding it behind a null would drop the most
    // consequential fact about an untracked account.
    const tracking = categoryOf(grade, 'tracking_coverage');
    expect(tracking.score).toBe(0);
    expect(tracking.basis).toBe('internal');
    expect(tracking.rationale).toMatch(/No conversion data/);
  });
});

describe('an invalid export (negative figures, unreadable cells)', () => {
  const grade = gradeFor(INVALID_CSV, []);

  /**
   * DOCUMENTED BEHAVIOUR
   *
   * 1. A cell that is not a number is treated as absent, not as zero. If every
   *    row's cell is unreadable the total is null and the category is
   *    unavailable.
   * 2. A spend total that is zero, negative, or smaller than one campaign's
   *    spend cannot carry a share, so the two share-based categories go
   *    unavailable rather than producing a figure like "132% of spend".
   * 3. Nothing is clamped into looking valid. No category is scored 0 on the
   *    strength of bad input.
   */
  it('treats unreadable cells as absent, not as zero', () => {
    const click = categoryOf(grade, 'click_engagement');
    expect(click.score).toBeNull();
    expect(click.basis).toBe('unavailable');
  });

  it('refuses to derive a share from a spend total that cannot carry one', () => {
    for (const category of ['conversion_performance', 'spend_distribution'] as const) {
      expect(categoryOf(grade, category).score).toBeNull();
      expect(categoryOf(grade, category).rationale).toMatch(/negative|cannot carry a share|cannot be used as a base/);
    }
  });

  it('emits no NaN, no Infinity and no out-of-range score', () => {
    const text = JSON.stringify(grade);
    expect(text).not.toMatch(/NaN|Infinity/);
    for (const category of grade.categories) {
      if (category.score === null) continue;
      expect(Number.isInteger(category.score)).toBe(true);
      expect(category.score).toBeGreaterThanOrEqual(0);
      expect(category.score).toBeLessThanOrEqual(100);
    }
  });
});

/* ================================================================ *
 * G3 — only verified benchmarks may score
 * ================================================================ */

describe('benchmark confidence', () => {
  it('admits only verified sources to the arithmetic', () => {
    expect([...SCORING_CONFIDENCES]).toEqual(['verified']);
  });

  it('scores against a verified benchmark', () => {
    const grade = gradeFor(REGRESSION_CSV, [benchmarkFor('ctr', 3.22, 2.0, 'verified')]);
    const click = categoryOf(grade, 'click_engagement');
    expect(click.basis).toBe('benchmark');
    expect(click.score).not.toBeNull();
  });

  it('never lets an indicative benchmark move a score', () => {
    const none = gradeFor(STRONG_CSV, []);
    const indicative = gradeFor(
      STRONG_CSV,
      STRONG_BENCHMARKS.map((comparison) =>
        comparison.available ? benchmarkFor(comparison.metric, comparison.actual, comparison.benchmark, 'indicative') : comparison,
      ),
    );
    // Shown in the report for context; invisible to the grade. Identical
    // output is the only assertion strong enough to prove that.
    expect(indicative).toEqual(none);
    expect(categoryOf(indicative, 'click_engagement').basis).toBe('unavailable');
  });

  it('never lets an insufficient record move a score', () => {
    const grade = gradeFor(REGRESSION_CSV, [benchmarkFor('ctr', 3.22, 2.0, 'insufficient')]);
    expect(categoryOf(grade, 'click_engagement').score).toBeNull();
    expect(categoryOf(grade, 'click_engagement').basis).toBe('unavailable');
  });

  it('picks the verified figure even when an indicative one is listed first', () => {
    const grade = gradeFor(REGRESSION_CSV, [
      benchmarkFor('ctr', 3.22, 10.0, 'indicative'),
      benchmarkFor('ctr', 3.22, 2.0, 'verified'),
    ]);
    const click = categoryOf(grade, 'click_engagement');
    expect(click.basis).toBe('benchmark');
    // The indicative figure would have scored this far below benchmark.
    expect(click.score!).toBeGreaterThan(BENCHMARK_PARITY_SCORE);
  });

  it('leaves benchmark-only categories unscored when there is no benchmark at all', () => {
    const grade = gradeFor(REGRESSION_CSV, []);
    expect(categoryOf(grade, 'click_engagement').basis).toBe('unavailable');
    expect(categoryOf(grade, 'cost_efficiency').basis).toBe('unavailable');
  });

  it('falls back to a verified cost-per-click benchmark, and says it did', () => {
    const grade = gradeFor(REGRESSION_CSV, [benchmarkFor('cpc', 1.12, 2.0, 'verified')]);
    const cost = categoryOf(grade, 'cost_efficiency');
    expect(cost.basis).toBe('benchmark');
    expect(cost.rationale).toMatch(/cost per click/i);
    expect(cost.rationale).toMatch(/no verified cost-per-conversion benchmark/i);
  });

  it('applies direction, so a cheap cost per conversion scores well', () => {
    const cheap = gradeFor(REGRESSION_CSV, [benchmarkFor('cpa', 80.64, 160.0, 'verified')]);
    const dear = gradeFor(REGRESSION_CSV, [benchmarkFor('cpa', 80.64, 40.0, 'verified')]);
    expect(categoryOf(cheap, 'cost_efficiency').score!).toBeGreaterThan(BENCHMARK_PARITY_SCORE);
    expect(categoryOf(dear, 'cost_efficiency').score!).toBeLessThan(BENCHMARK_PARITY_SCORE);
  });
});

/* ================================================================ *
 * G4 — coverage is weight, not category count
 * ================================================================ */

describe('coverage', () => {
  it('reports the published figure for the regression fixture', () => {
    const grade = gradeFor(REGRESSION_CSV, []);
    expect(grade.coverage).toBe(0.55);
    expect(grade.score).toBe(63);
    expect(grade.letter).toBe('D');
  });

  it('is the share of WEIGHT scored, not the share of categories', () => {
    const grade = gradeFor(REGRESSION_CSV, []);
    const scored = grade.categories.filter((category) => category.score !== null);

    // Three of five categories score here. Category-counting would publish
    // 0.6; the grade is made of weight, and three of these weigh 55.
    expect(scored).toHaveLength(3);
    expect(scored.length / grade.categories.length).toBe(0.6);
    expect(grade.coverage).toBe(0.55);
  });

  it('matches the scored weight on every fixture', () => {
    for (const fixture of FIXTURES) {
      const grade = gradeFor(fixture.csv, fixture.comparisons);
      const scoredWeight = grade.categories
        .filter((category) => category.score !== null)
        .reduce((sum, category) => sum + category.weight, 0);
      const totalWeight = grade.categories.reduce((sum, category) => sum + category.weight, 0);
      expect(grade.coverage).toBeCloseTo(scoredWeight / totalWeight, 10);
    }
  });

  it('withholds the headline grade below the floor and publishes it at or above', () => {
    for (const fixture of FIXTURES) {
      const grade = gradeFor(fixture.csv, fixture.comparisons);
      if (grade.coverage < MIN_COVERAGE_FOR_SCORE) {
        expect(grade.score).toBeNull();
        expect(grade.letter).toBeNull();
        expect(grade.scopeNote).toMatch(/No overall grade is shown/);
      } else {
        expect(grade.score).not.toBeNull();
        expect(grade.letter).toMatch(/^[A-F]$/);
      }
    }
  });

  it('averages over scored weight only, so a null neither inflates nor deflates', () => {
    for (const fixture of FIXTURES) {
      const grade = gradeFor(fixture.csv, fixture.comparisons);
      const scored = grade.categories.filter((category) => category.score !== null);
      const scoredWeight = scored.reduce((sum, category) => sum + category.weight, 0);
      if (scoredWeight === 0 || grade.score === null) continue;

      const expected = Math.round(
        scored.reduce((sum, category) => sum + category.score! * category.weight, 0) / scoredWeight,
      );
      expect(grade.score).toBe(expected);
    }
  });

  it('honours a weight override and keeps coverage consistent with it', () => {
    const base = gradeCsvPerformance({
      analysis: analyze(parseReport(REGRESSION_CSV)),
      findings: [],
      comparisons: [],
    });
    const reweighted = gradeCsvPerformance({
      analysis: analyze(parseReport(REGRESSION_CSV)),
      findings: [],
      comparisons: [],
      weights: { tracking_coverage: 0 },
    });

    expect(categoryOf(reweighted, 'tracking_coverage').weight).toBe(0);
    // A zero-weight category cannot carry the grade, so dropping the perfect
    // tracking score must pull the headline down.
    expect(reweighted.score!).toBeLessThan(base.score!);
  });
});

/* ================================================================ *
 * G5 — reproducibility, and no float drift
 * ================================================================ */

describe('reproducibility', () => {
  it('returns identical output for identical input, every time', () => {
    for (const fixture of FIXTURES) {
      const first = gradeFor(fixture.csv, fixture.comparisons);
      const second = gradeFor(fixture.csv, fixture.comparisons);
      expect(second).toEqual(first);
      expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    }
  });

  it('emits every score as an integer 0-100, or null', () => {
    for (const fixture of FIXTURES) {
      const grade = gradeFor(fixture.csv, fixture.comparisons);
      for (const category of grade.categories) {
        if (category.score === null) continue;
        expect(Number.isInteger(category.score)).toBe(true);
        expect(category.score).toBeGreaterThanOrEqual(0);
        expect(category.score).toBeLessThanOrEqual(100);
      }
      if (grade.score !== null) {
        expect(Number.isInteger(grade.score)).toBe(true);
        expect(grade.score).toBeGreaterThanOrEqual(0);
        expect(grade.score).toBeLessThanOrEqual(100);
      }
    }
  });

  it('never lets an unrounded float reach the output', () => {
    // 37.99603174603175 was published as a category score on the regression
    // fixture. The same input now rounds to 38 before it leaves the engine.
    const grade = gradeFor(REGRESSION_CSV, []);
    expect(categoryOf(grade, 'conversion_performance').score).toBe(38);
    expect(categoryOf(grade, 'spend_distribution').score).toBe(81);
    expect(JSON.stringify(grade)).not.toMatch(/"score":\s*-?\d+\.\d/);
  });

  it('keeps coverage at a stable precision', () => {
    for (const fixture of FIXTURES) {
      const coverage = gradeFor(fixture.csv, fixture.comparisons).coverage;
      expect(coverage).toBeGreaterThanOrEqual(0);
      expect(coverage).toBeLessThanOrEqual(1);
      expect(Number(coverage.toFixed(4))).toBe(coverage);
    }
  });
});

/* ================================================================ *
 * G7 — the grade is not an account health score, and says so always
 * ================================================================ */

describe('scope', () => {
  it('carries the scope note on every path, including the ones with no grade', () => {
    for (const platform of ['google_ads', 'meta_ads'] as const) {
      for (const fixture of FIXTURES) {
        const grade = gradeFor(fixture.csv, fixture.comparisons, platform);
        expect(grade.scopeNote).toMatch(/based on the metrics available in the uploaded CSV/i);
        expect(grade.scopeNote).toMatch(/does not evaluate/i);
      }
    }
  });

  it('names each platform’s OWN diagnostics and never the other’s', () => {
    const google = gradeFor(FIXTURES[0]!.csv, [], 'google_ads').scopeNote;
    const meta = gradeFor(FIXTURES[0]!.csv, [], 'meta_ads').scopeNote;

    // Quality Score and impression share do not exist on Meta. Telling a Meta
    // advertiser they were not evaluated is true, useless, and makes the rest
    // of the sentence read as boilerplate.
    expect(google).toMatch(/Quality Score/);
    expect(google).toMatch(/impression share/);
    expect(meta).not.toMatch(/Quality Score/i);
    expect(meta).not.toMatch(/impression share/i);
    expect(meta).toMatch(/creative|audience|placement|frequency|ad set/i);
    expect(google).not.toMatch(/ad set|audience overlap/i);
  });

  it('never claims to measure the health of an account', () => {
    for (const fixture of FIXTURES) {
      const grade = gradeFor(fixture.csv, fixture.comparisons);
      const text = JSON.stringify(grade).toLowerCase();
      expect(text).not.toContain('account health');
      expect(text).not.toContain('overall health');
    }
  });

  it('explains every category, scored or not', () => {
    for (const fixture of FIXTURES) {
      const grade = gradeFor(fixture.csv, fixture.comparisons);
      for (const category of grade.categories) {
        expect(category.rationale.length).toBeGreaterThan(20);
        // An unscored category must say why, or it reads as a zero.
        if (category.score === null) expect(category.basis).toBe('unavailable');
        if (category.basis === 'unavailable') expect(category.score).toBeNull();
      }
    }
  });

  it('returns one entry per grade category, always, whatever the file contained', () => {
    for (const fixture of FIXTURES) {
      const grade = gradeFor(fixture.csv, fixture.comparisons);
      expect(grade.categories.map((category) => category.category)).toEqual([...GRADE_CATEGORIES]);
    }
  });
});

/* ================================================================ *
 * G8 — a market with no benchmarks must not look like a bad account
 * ================================================================ *
 * The spec's rule: the grade must separate PERFORMANCE from how much we can
 * see. A Pakistani advertiser and a US advertiser with byte-identical exports
 * differ only in whether published research exists for their market, and the
 * one that does not must not be graded down for it.
 *
 * The invariant the engine actually guarantees is stronger and simpler than
 * "the score is identical": a missing benchmark never PRODUCES a score. It
 * produces `null` and `basis: 'unavailable'`, and that weight leaves the
 * denominator, so there is no arithmetic path from "no benchmark" to a low
 * number. Coverage falls; the score does not.
 * ================================================================ */

describe('benchmark unavailability is isolated from the score', () => {
  it('never turns an absent benchmark into a category score', () => {
    for (const fixture of FIXTURES) {
      const benchmarked = gradeFor(fixture.csv, fixture.comparisons);
      const bare = gradeFor(fixture.csv, []);

      for (const category of GRADE_CATEGORIES) {
        const withBenchmark = categoryOf(benchmarked, category);
        const without = categoryOf(bare, category);
        if (withBenchmark.basis !== 'benchmark') continue;

        // Removing the benchmark either leaves the category unscored, or
        // re-scores it from the account's own data.
        expect(['unavailable', 'internal']).toContain(without.basis);
        if (without.basis === 'unavailable') expect(without.score).toBeNull();

        // A zero may only ever be a MEASUREMENT. An internal score of 0 has
        // to be backed by a rationale stating the 100% that produced it;
        // anything else would be a research gap reported as a failure, which
        // is the thing this whole suite exists to prevent.
        if (without.basis === 'internal' && without.score === 0) {
          expect(without.rationale, `${category} scored 0 without stating why`).toMatch(/100%/);
        }
      }
    }
  });

  it('removes the unscorable weight from the denominator instead of dividing by it', () => {
    const bare = gradeFor(STRONG_CSV, []);
    const scored = bare.categories.filter((category) => category.score !== null);
    const scoredWeight = scored.reduce((total, category) => total + category.weight, 0);
    const totalWeight = bare.categories.reduce((total, category) => total + category.weight, 0);

    expect(bare.coverage).toBeCloseTo(scoredWeight / totalWeight, 4);
    // A null left in the divisor would deflate the grade exactly as a zero
    // would. The mean is over the scored weight only.
    const mean = scored.reduce((t, c) => t + (c.score ?? 0) * c.weight, 0) / scoredWeight;
    expect(bare.score).toBe(Math.round(mean));
  });

  it('does not score an excellent account lower for having no benchmarks', () => {
    // Same CSV, two markets. The only difference is whether published research
    // exists — nothing about the advertising changed.
    const withBenchmarks = gradeFor(STRONG_CSV, STRONG_BENCHMARKS);
    const noBenchmarkMarket = gradeFor(STRONG_CSV, []);

    expect(withBenchmarks.score).not.toBeNull();
    expect(noBenchmarkMarket.score).not.toBeNull();
    expect(noBenchmarkMarket.score!).toBeGreaterThanOrEqual(withBenchmarks.score!);

    // And the grade still publishes, because what is left clears the bar.
    expect(noBenchmarkMarket.coverage).toBeGreaterThanOrEqual(MIN_COVERAGE_FOR_SCORE);
    expect(noBenchmarkMarket.letter).toBe('A');
  });

  it('shows the loss as coverage, which is what coverage is for', () => {
    const withBenchmarks = gradeFor(STRONG_CSV, STRONG_BENCHMARKS);
    const noBenchmarkMarket = gradeFor(STRONG_CSV, []);

    // Coverage is the honest casualty of a missing benchmark; the score is not.
    expect(noBenchmarkMarket.coverage).toBeLessThan(withBenchmarks.coverage);
    expect(withBenchmarks.coverage).toBe(1);
    expect(noBenchmarkMarket.coverage).toBe(0.55);
  });

  it('refuses an indicative source the same way in both markets', () => {
    // An indicative figure is not a benchmark for scoring purposes, so a
    // market that has only indicative data must grade exactly like one that
    // has none — not somewhere in between.
    const indicative = STRONG_BENCHMARKS.map((comparison) =>
      comparison.available
        ? benchmarkFor(comparison.metric, comparison.actual, comparison.benchmark, 'indicative')
        : comparison,
    );
    expect(SCORING_CONFIDENCES).not.toContain('indicative' as BenchmarkConfidence);
    expect(gradeFor(STRONG_CSV, indicative)).toEqual(gradeFor(STRONG_CSV, []));
  });
});

/* ================================================================ *
 * G9 — the grade carries the confidence dimensions alongside coverage
 * ================================================================ */

describe('the grade and the confidence report travel together', () => {
  const csv = STRONG_CSV;
  const report = parseReport(csv);
  const analysis = analyze(report, 'google_ads');

  function graded(comparisons: BenchmarkComparison[], market: 'global_us' | 'pakistan') {
    return gradeWithConfidence({
      analysis,
      findings: [],
      comparisons,
      platform: 'google_ads',
      report,
      market,
    });
  }

  it('produces exactly the same grade as gradeCsvPerformance', () => {
    const plain = gradeCsvPerformance({ analysis, findings: [], comparisons: STRONG_BENCHMARKS, platform: 'google_ads' });
    const { confidence, ...combined } = graded(STRONG_BENCHMARKS, 'global_us');
    // The confidence report is reported ALONGSIDE the score, never into it.
    expect(combined).toEqual(plain);
    expect(confidence.dimensions).toHaveLength(6);
  });

  it('leaves gradeCsvPerformance byte-identical when no confidence report is passed', () => {
    const grade = gradeCsvPerformance({ analysis, findings: [], comparisons: [], platform: 'google_ads' });
    expect(Object.keys(grade)).not.toContain('confidence');
  });

  it('carries a supplied confidence report through untouched', () => {
    const confidence = assessConfidence({
      analysis,
      comparisons: [],
      findings: [],
      platform: 'google_ads',
      report,
      market: 'pakistan',
    });
    const grade = gradeCsvPerformance({ analysis, findings: [], comparisons: [], platform: 'google_ads', confidence });
    expect(grade.confidence).toEqual(confidence);
  });

  it('keeps coverage meaning exactly what it meant, next to five things it never meant', () => {
    const grade = graded([], 'pakistan');

    // Unchanged: the share of the grade's WEIGHT that could be scored.
    expect(grade.coverage).toBe(0.55);

    // And now, separately, what the single figure used to be asked to carry.
    expect(dimensionOf(grade.confidence, 'data_completeness').value).toBe(1);
    expect(dimensionOf(grade.confidence, 'data_validity').value).toBe(1);
    expect(dimensionOf(grade.confidence, 'metric_coverage').value).toBe(1);
    expect(dimensionOf(grade.confidence, 'benchmark_coverage').value).toBe(0);
    expect(dimensionOf(grade.confidence, 'historical_confidence').value).toBeNull();
  });

  it('states benchmark_unavailable beside a grade of A, which is the whole point', () => {
    const grade = graded([], 'pakistan');
    // An excellent account in a market with no research: a top grade and an
    // explicit statement that the comparison layer is absent. Neither figure
    // is allowed to stand in for the other.
    expect(grade.letter).toBe('A');
    expect(grade.confidence.state).toBe('benchmark_unavailable');
    expect(dimensionOf(grade.confidence, 'benchmark_coverage').remedy).toMatch(/nothing in your export/i);
  });

  it('does not let the confidence report move the score', () => {
    const rich = graded(STRONG_BENCHMARKS, 'global_us');
    const bare = graded([], 'pakistan');
    expect(bare.score!).toBeGreaterThanOrEqual(rich.score!);
    expect(rich.confidence.state).not.toBe(bare.confidence.state);
  });
});

/* ───────────── regression: direction-neutral benchmark wording ───────────── */

describe('a rationale never contradicts the score it explains', () => {
  /**
   * Found by reading a generated PDF, not by a unit test.
   *
   * A CPA of 21.70 against a benchmark of 72.97 scored 100/100 — correctly,
   * because a cheap CPA is good — above a sentence reading "far above the
   * benchmark by 70%". The score and the words pointed opposite ways, because
   * the band labels described advantage using a word that also describes
   * numeric position.
   */
  it('says AHEAD and BEHIND, never above and below', () => {
    for (const band of BENCHMARK_BANDS) {
      expect(band.label, band.label).not.toMatch(/\babove\b|\bbelow\b/i);
      expect(band.label, band.label).toMatch(/\bahead\b|\bbehind\b/i);
    }
  });

  it('describes a cheap CPA as ahead of benchmark, not above it', () => {
    // 21.70 against 72.97: numerically BELOW, analytically AHEAD. The helper
    // derives `assessment` from METRIC_DIRECTION rather than being told.
    const grade = gradeFor(STRONG_CSV, [benchmarkFor('cpa', 21.7, 72.97)]);
    const cost = categoryOf(grade, 'cost_efficiency');

    expect(cost.score).toBe(100);
    expect(cost.rationale).toMatch(/ahead of the benchmark/);
    expect(cost.rationale).not.toMatch(/above the benchmark/);
  });

  it('describes a weak CTR as behind the benchmark', () => {
    const engagement = categoryOf(
      gradeFor(STRONG_CSV, [benchmarkFor('ctr', 2.76, 5.66)]),
      'click_engagement',
    );
    expect(engagement.rationale).toMatch(/behind the benchmark/);
    expect(engagement.rationale).not.toMatch(/below the benchmark/);
    expect(engagement.score).toBeLessThan(BENCHMARK_PARITY_SCORE);
  });
});

/* ───────── regression: a grade must not contradict its own findings ───────── */

describe('spend that did not pay for itself is scored, not ignored', () => {
  /**
   * From a real upload. Every campaign recorded at least one conversion, so
   * the only internal test being applied — share of spend on campaigns with
   * NO conversions — found nothing and scored 100/100. Meanwhile 56% of spend
   * sat on two campaigns running at 0.43x and 0.28x return, and the findings
   * list on the same page said five things were worth fixing.
   *
   * An A next to that is not a defensible number.
   */
  const ECOMMERCE_PK = [
    'Campaign,Impressions,Clicks,Cost,Conversions,Conv. value',
    'Brand,15200,910,320.50,62,5122.00',
    'Shopping - Best Sellers,48000,1450,1180.75,74,6293.40',
    'Generic - Broad,92000,1100,1650.00,9,709.50', // 0.43x — 42.3% of spend
    'Competitors,21000,260,540.30,2,151.28', //        0.28x — 13.8% of spend
    'Remarketing,33500,620,210.90,41,3378.70',
  ].join('\n');

  it('no longer awards full marks to an account losing money on 56% of its spend', () => {
    const grade = gradeFor(ECOMMERCE_PK);
    const conversion = categoryOf(grade, 'conversion_performance');

    // 1650.00 + 540.30 = 2190.30 of 3902.45 = 56.1%
    expect(conversion.score).not.toBe(100);
    expect(conversion.score).toBeLessThan(60);
    expect(conversion.rationale).toMatch(/returned less in recorded conversion value than they cost/);
    expect(conversion.rationale).toMatch(/56%/);
  });

  it('still asks the only answerable question when conversion value is absent', () => {
    // Same campaigns, value column removed. Return is unknowable, so the test
    // falls back to whether anything converted at all — and every campaign did.
    const noValue = ECOMMERCE_PK.split('\n')
      .map((line) => line.split(',').slice(0, 5).join(','))
      .join('\n');

    const conversion = categoryOf(gradeFor(noValue), 'conversion_performance');
    expect(conversion.rationale).toMatch(/no recorded conversions/);
    expect(conversion.score).toBe(100);
  });

  it('never counts a blank conversion value cell as a loss', () => {
    // An empty cell is not a zero return. Inventing a failure out of a blank
    // is the same error as counting a blank conversions cell as zero.
    const blanks = [
      'Campaign,Impressions,Clicks,Cost,Conversions,Conv. value',
      'Brand,15200,910,320.50,62,',
      'Generic,92000,1100,1650.00,9,',
    ].join('\n');

    const conversion = categoryOf(gradeFor(blanks), 'conversion_performance');
    expect(conversion.rationale).toMatch(/no recorded conversions/);
    expect(conversion.score).toBe(100);
  });

  it('a campaign with spend and zero conversions is still caught when value is present', () => {
    const withDead = [
      'Campaign,Impressions,Clicks,Cost,Conversions,Conv. value',
      'Good,20000,1000,400.00,50,4000.00',
      'Dead,20000,900,400.00,0,0.00',
    ].join('\n');

    const conversion = categoryOf(gradeFor(withDead), 'conversion_performance');
    // The break-even test strictly contains the non-converting one.
    expect(conversion.score).toBeLessThan(60);
  });
});

/* ================================================================ *
 * G9 — the arithmetic is reproducible by the person reading it
 * ================================================================ *
 * A published report read "Grade D, 69/100, 55% coverage" over three category
 * scores of 44, 100 and 100. No mean of those three is 69, the two categories
 * missing from the sum were missing from the page, and the reader had no way
 * to get from what was shown to what was claimed.
 *
 * Every test below is about reaching the printed number by hand. None of them
 * asserts a different score: the grade is unchanged, it is now checkable.
 * ================================================================ */

/**
 * The live fixture, rebuilt from its published figures.
 *
 * Four campaigns, two of them returning less than they cost. 56% of spend
 * below break-even scores conversion_performance at 44; the largest campaign
 * holds 28% of spend, so spend_distribution scores 100; both outcome columns
 * are present, so tracking_coverage scores 100. There is no verified benchmark
 * in the comparisons, so click_engagement (25) and cost_efficiency (20) cannot
 * be scored and their weight leaves the divisor — exactly the shape of the
 * report that could not be reproduced.
 */
const WORKED_EXAMPLE_CSV = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Losing A,100000,2000,280.00,4,100.00',
  'Losing B,100000,2000,280.00,4,100.00',
  'Winning A,100000,2000,220.00,40,1000.00',
  'Winning B,100000,2000,220.00,40,1000.00',
].join('\n');

function contributionOf(breakdown: GradeBreakdown, category: GradeCategory): CategoryContribution {
  const found = breakdown.contributions.find((entry) => entry.category === category);
  if (!found) throw new Error(`no contribution row for ${category}`);
  return found;
}

describe('the grade publishes the arithmetic that produced it', () => {
  it('reproduces the live report: 44×30 + 100×10 + 100×15 over 55 is 69', () => {
    const grade = gradeFor(WORKED_EXAMPLE_CSV, []);
    const breakdown = grade.breakdown;

    // The published figures, first — this is the report that could not be checked.
    expect(grade.score).toBe(69);
    expect(grade.letter).toBe('D');
    expect(grade.coverage).toBe(0.55);

    expect(contributionOf(breakdown, 'conversion_performance').score).toBe(44);
    expect(contributionOf(breakdown, 'spend_distribution').score).toBe(100);
    expect(contributionOf(breakdown, 'tracking_coverage').score).toBe(100);
    expect(contributionOf(breakdown, 'click_engagement').score).toBeNull();
    expect(contributionOf(breakdown, 'cost_efficiency').score).toBeNull();

    // The divisor, which is what was missing. 25 + 20 left it.
    expect(breakdown.totalWeight).toBe(100);
    expect(breakdown.excludedWeight).toBe(45);
    expect(breakdown.denominator).toBe(55);

    // And the step the reader could not take: points, not scores.
    expect(contributionOf(breakdown, 'conversion_performance').contribution).toBeCloseTo((44 * 30) / 55, 4);
    expect(contributionOf(breakdown, 'spend_distribution').contribution).toBeCloseTo((100 * 10) / 55, 4);
    expect(contributionOf(breakdown, 'tracking_coverage').contribution).toBeCloseTo((100 * 15) / 55, 4);
    expect(breakdown.summedContributions).toBeCloseTo(3820 / 55, 4);
    expect(breakdown.rawScore).toBe(69);
  });

  it('writes the sum out in the worked example, divisor and all', () => {
    const breakdown = gradeFor(WORKED_EXAMPLE_CSV, []).breakdown;
    expect(breakdown.workedExample).toContain('44 × 30');
    expect(breakdown.workedExample).toContain('100 × 10');
    expect(breakdown.workedExample).toContain('100 × 15');
    expect(breakdown.workedExample).toContain('/ 55');
    expect(breakdown.workedExample).toContain('69');
    // The categories that left the divisor, named with the weight they took.
    expect(breakdown.workedExample).toMatch(/Click engagement \(25\)/);
    expect(breakdown.workedExample).toMatch(/Cost efficiency \(20\)/);
  });

  it('sums the contributions to the score on every fixture, within the published tolerance', () => {
    for (const fixture of FIXTURES) {
      const breakdown = gradeFor(fixture.csv, fixture.comparisons).breakdown;
      const summed = breakdown.contributions.reduce((total, entry) => total + (entry.contribution ?? 0), 0);

      if (breakdown.rawScore === null) {
        // Nothing scored: no contributions, and no sum to check.
        expect(breakdown.summedContributions).toBeNull();
        expect(summed).toBe(0);
        continue;
      }

      // Σ contributions is the score before the single rounding step, and the
      // tolerance is stated on the breakdown rather than chosen by this test.
      expect(Math.abs(summed - breakdown.summedContributions!)).toBeLessThanOrEqual(breakdown.tolerance);
      expect(breakdown.tolerance).toBe(CONTRIBUTION_SUM_TOLERANCE);

      // And with the rounding disclosed, the printed integer is reachable too.
      expect(summed + breakdown.roundingAdjustment!).toBeCloseTo(breakdown.rawScore, 2);
      expect(Math.round(breakdown.summedContributions!)).toBe(breakdown.rawScore);
    }
  });

  it('matches the grade it is attached to, score for score, on every fixture', () => {
    for (const fixture of FIXTURES) {
      const grade = gradeFor(fixture.csv, fixture.comparisons);
      const breakdown = grade.breakdown;

      expect(breakdown.publishedScore).toBe(grade.score);
      expect(breakdown.letter).toBe(grade.letter);
      expect(breakdown.coverage).toBe(grade.coverage);
      expect(breakdown.contributions).toHaveLength(grade.categories.length);

      for (const category of grade.categories) {
        const entry = contributionOf(breakdown, category.category);
        expect(entry.score).toBe(category.score);
        expect(entry.weight).toBe(category.weight);
        expect(entry.basis).toBe(category.basis);
        expect(entry.rationale).toBe(category.rationale);
        expect(entry.scored).toBe(category.score !== null);
      }
    }
  });

  it('puts every weight on one side of the divisor and nowhere else', () => {
    for (const fixture of FIXTURES) {
      const breakdown = gradeFor(fixture.csv, fixture.comparisons).breakdown;
      const scoredWeight = breakdown.contributions
        .filter((entry) => entry.scored)
        .reduce((total, entry) => total + entry.weight, 0);

      expect(scoredWeight).toBe(breakdown.denominator);
      expect(breakdown.denominator + breakdown.excludedWeight).toBe(breakdown.totalWeight);
      expect(breakdown.scored).toEqual(
        breakdown.contributions.filter((entry) => entry.scored).map((entry) => entry.category),
      );
      expect(breakdown.unscored).toEqual(
        breakdown.contributions.filter((entry) => !entry.scored).map((entry) => entry.category),
      );
    }
  });

  it('makes the effective weights of the scored categories sum to 1', () => {
    for (const fixture of FIXTURES) {
      const breakdown = gradeFor(fixture.csv, fixture.comparisons).breakdown;
      if (breakdown.denominator === 0) continue;
      const total = breakdown.contributions.reduce((sum, entry) => sum + (entry.effectiveWeight ?? 0), 0);
      expect(total).toBeCloseTo(1, 4);
    }
  });

  it('gives every unscored category an exclusion reason, and no scored one a reason to be excluded', () => {
    for (const fixture of FIXTURES) {
      const breakdown = gradeFor(fixture.csv, fixture.comparisons).breakdown;
      for (const entry of breakdown.contributions) {
        if (entry.scored) {
          expect(entry.exclusionReason).toBeNull();
          expect(entry.effectiveWeight).not.toBeNull();
          expect(entry.contribution).not.toBeNull();
          continue;
        }
        // Missing is not zero: an excluded category contributes nothing at
        // all, which is a different value from contributing 0 points.
        expect(entry.contribution).toBeNull();
        expect(entry.effectiveWeight).toBeNull();
        expect(entry.exclusionReason).toBeTruthy();
        // The reason is the scoring model's own sentence, not a new one.
        const definition = SCORING_MODEL.find((candidate) => candidate.category === entry.category)!;
        expect(entry.exclusionReason).toBe(definition.missingNote);
      }
    }
  });

  it('carries the weights, scores, policies and labels the spec requires on every dimension', () => {
    const breakdown = gradeFor(WORKED_EXAMPLE_CSV, []).breakdown;
    for (const entry of breakdown.contributions) {
      const definition = SCORING_MODEL.find((candidate) => candidate.category === entry.category)!;
      expect(entry.label).toBe(definition.label);
      expect(entry.missing).toBe(definition.missing);
      expect(Number.isInteger(entry.weight)).toBe(true);
    }
    expect(breakdown.method.length).toBeGreaterThan(40);
    expect(breakdown.missingDataPolicy).toMatch(/never 0/);
    expect(breakdown.missingDataPolicy).toMatch(/leaves the divisor/);
  });

  it('keeps showing the arithmetic when the headline is withheld', () => {
    const grade = gradeFor(MINIMAL_CSV, []);
    const breakdown = grade.breakdown;

    expect(grade.score).toBeNull();
    expect(breakdown.publishedScore).toBeNull();
    expect(breakdown.withheld).toBe(true);
    // The grade is withheld, not the explanation of what it would have been.
    expect(breakdown.rawScore).not.toBeNull();
    expect(breakdown.denominator).toBeGreaterThan(0);
    expect(breakdown.workedExample).toMatch(/No grade is published/);
    expect(breakdown.workedExample).toMatch(/at least 40%/);
  });

  it('publishes nothing to sum when nothing could be scored', () => {
    // Every weight moved off the scorable categories, so the divisor is empty.
    const grade = gradeCsvPerformance({
      analysis: analyze(parseReport(MINIMAL_CSV), 'google_ads'),
      findings: [],
      comparisons: [],
      weights: Object.fromEntries(GRADE_CATEGORIES.map((category) => [category, 0])),
    });

    expect(grade.breakdown.denominator).toBe(0);
    expect(grade.breakdown.summedContributions).toBeNull();
    expect(grade.breakdown.rawScore).toBeNull();
    expect(grade.breakdown.roundingAdjustment).toBeNull();
    expect(grade.breakdown.withheld).toBe(false);
    expect(grade.breakdown.workedExample).toMatch(/no arithmetic to show/);
  });

  it('follows a weight override into the divisor and the contributions', () => {
    const grade = gradeCsvPerformance({
      analysis: analyze(parseReport(WORKED_EXAMPLE_CSV), 'google_ads'),
      findings: [],
      comparisons: [],
      weights: { tracking_coverage: 0 },
    });

    expect(grade.breakdown.denominator).toBe(40);
    expect(contributionOf(grade.breakdown, 'tracking_coverage').weight).toBe(0);
    expect(contributionOf(grade.breakdown, 'tracking_coverage').contribution).toBe(0);
    expect(grade.breakdown.summedContributions).toBeCloseTo((44 * 30 + 100 * 10) / 40, 4);
  });

  it('is built from a category list alone, so the arithmetic can be checked without a file', () => {
    // The published example, hand-written. Same numbers, no CSV in the way.
    const breakdown = buildGradeBreakdown([
      { category: 'click_engagement', score: null, weight: 25, rationale: 'no benchmark', basis: 'unavailable' },
      { category: 'conversion_performance', score: 44, weight: 30, rationale: 'internal', basis: 'internal' },
      { category: 'cost_efficiency', score: null, weight: 20, rationale: 'no benchmark', basis: 'unavailable' },
      { category: 'spend_distribution', score: 100, weight: 10, rationale: 'internal', basis: 'internal' },
      { category: 'tracking_coverage', score: 100, weight: 15, rationale: 'internal', basis: 'internal' },
    ]);

    expect(breakdown.denominator).toBe(55);
    expect(breakdown.summedContributions).toBeCloseTo(69.4545, 4);
    expect(breakdown.publishedScore).toBe(69);
    expect(breakdown.letter).toBe('D');
    expect(breakdown.coverage).toBe(0.55);
  });

  it('travels on the grade the report reads, so a score cannot be rendered without its sum', () => {
    const grade = gradeWithConfidence({
      analysis: analyze(parseReport(WORKED_EXAMPLE_CSV), 'google_ads'),
      findings: [],
      comparisons: [],
      platform: 'google_ads',
      report: parseReport(WORKED_EXAMPLE_CSV),
    });

    expect(grade.breakdown.publishedScore).toBe(grade.score);
    expect(grade.breakdown.denominator).toBe(55);
    // Confidence and breakdown answer different questions and both travel.
    expect(grade.confidence.dimensions).toHaveLength(6);
  });

  it('is reproducible: the same input yields the same breakdown, byte for byte', () => {
    for (const fixture of FIXTURES) {
      const first = gradeFor(fixture.csv, fixture.comparisons).breakdown;
      const second = gradeFor(fixture.csv, fixture.comparisons).breakdown;
      expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    }
  });

  it('changes no score: the breakdown is disclosure, not re-scoring', () => {
    // Guards the one thing this work was not allowed to do. The figures are
    // the ones the grade published before the breakdown existed.
    const regression = gradeFor(REGRESSION_CSV, []);
    expect(regression.score).toBe(63);
    expect(regression.letter).toBe('D');
    expect(regression.coverage).toBe(0.55);
    expect(categoryOf(regression, 'conversion_performance').score).toBe(38);
    expect(categoryOf(regression, 'spend_distribution').score).toBe(81);

    const strong = gradeFor(STRONG_CSV, STRONG_BENCHMARKS);
    expect(strong.coverage).toBe(1);
    expect(DEFAULT_WEIGHTS).toEqual({
      click_engagement: 25,
      conversion_performance: 30,
      cost_efficiency: 20,
      spend_distribution: 10,
      tracking_coverage: 15,
    });
  });
});
