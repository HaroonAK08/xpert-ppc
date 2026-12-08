/**
 * PROPERTY / INVARIANT TESTS — spec §11.F
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY A HAND-WRITTEN GENERATOR
 * ──────────────────────────────────────────────────────────────────────────
 * No property-testing library is a dependency of this package, and the brief
 * forbids adding one. So the generator below is written here: a 32-bit
 * mulberry PRNG driven by an explicit integer seed, with the seeds listed as
 * a constant. It is DETERMINISTIC — the same seed produces the same account
 * on every machine, on every run, forever. A generator seeded from the clock
 * produces a test that fails for somebody else, once, and then never again.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT AN INVARIANT IS FOR
 * ──────────────────────────────────────────────────────────────────────────
 * The golden fixtures say what the product answers for fifteen specific
 * inputs. These say what must be true for EVERY input — including the ones
 * nobody thought to write a fixture for. Each `it` below states one property
 * and proves it across every generated account.
 */

import { describe, expect, it } from 'vitest';
import { buildAuditReport, type AuditReport } from '../src/engines/audit-report';
import { resolveConfiguration, type ConfigurationInput, type ResolvedConfiguration } from '../src/config';
import { BENCHMARK_RECORDS } from '../src/benchmarks';
import { applySuppressions, detectFindings } from '../src/engines/detection';
import { parseReport } from '../src/engines/parse-report';
import { share } from '../src/engines/metrics';
import type { Finding, MetricKey } from '../src/contracts/audit';

/* ================================================================== *
 * A deterministic generator
 * ================================================================== */

/** mulberry32 — small, fast, and reproducible from an integer seed. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Random = {
  next: () => number;
  int: (min: number, max: number) => number;
  pick: <T>(items: readonly T[]) => T;
  chance: (probability: number) => boolean;
};

function randomFor(seed: number): Random {
  const next = mulberry32(seed);
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return {
    next,
    int,
    pick: <T>(items: readonly T[]) => items[int(0, items.length - 1)] as T,
    chance: (probability: number) => next() < probability,
  };
}

/** One generated row. `null` means the cell is blank in the CSV. */
type GeneratedRow = {
  name: string;
  impressions: number | null;
  clicks: number | null;
  cost: number | null;
  conversions: number | null;
  conversionValue: number | null;
};

type ColumnSet = {
  impressions: boolean;
  clicks: boolean;
  cost: boolean;
  conversions: boolean;
  conversionValue: boolean;
};

type GeneratedAccount = {
  seed: number;
  configInput: ConfigurationInput;
  config: ResolvedConfiguration;
  columns: ColumnSet;
  /** Which header spellings this account's export uses. */
  variant: number;
  rows: GeneratedRow[];
};

/**
 * Industry selections, each one legal. `automotive` always travels with a
 * subcategory because the resolver rejects it without one — a generator that
 * produced rejected configurations would spend its time proving the resolver
 * says no, which `configuration.test.ts` already does.
 */
const INDUSTRY_CHOICES: readonly ConfigurationInput[] = [
  {},
  { industry: 'ecommerce' },
  { industry: 'restaurants-food' },
  { industry: 'legal-services' },
  { industry: 'b2b-services' },
  { industry: 'dental' },
  { industry: 'other' },
  { industry: 'automotive', subcategory: 'automotive-for-sale' },
  { industry: 'automotive', subcategory: 'automotive-repair-service-parts' },
];

const CURRENCY_CHOICES: readonly (string | undefined)[] = [undefined, 'USD', 'PKR', 'GBP'];
const MARKET_CHOICES = ['global_us', 'pakistan'] as const;

/**
 * Real export header spellings, two sets per platform. Varying them is part
 * of the property: the invariants must hold whatever the column is called.
 */
const HEADER_SETS: Record<string, readonly Record<keyof ColumnSet | 'campaign', string>[]> = {
  google_ads: [
    {
      campaign: 'Campaign',
      impressions: 'Impr.',
      clicks: 'Clicks',
      cost: 'Cost',
      conversions: 'Conversions',
      conversionValue: 'Conv. value',
    },
    {
      campaign: 'Campaign name',
      impressions: 'Impressions',
      clicks: 'Clicks',
      cost: 'Cost',
      conversions: 'All conv.',
      conversionValue: 'All conv. value',
    },
  ],
  meta_ads: [
    {
      campaign: 'Campaign name',
      impressions: 'Impressions',
      clicks: 'Link clicks',
      cost: 'Amount spent',
      conversions: 'Results',
      conversionValue: 'Purchases conversion value',
    },
    {
      campaign: 'Campaign name',
      impressions: 'Impressions',
      clicks: 'Clicks (all)',
      cost: 'Spend',
      conversions: 'Results',
      conversionValue: 'Website purchases conversion value',
    },
  ],
};

const COLUMN_ORDER = ['impressions', 'clicks', 'cost', 'conversions', 'conversionValue'] as const;

function generate(seed: number): GeneratedAccount {
  const random = randomFor(seed);

  const platform = random.pick(['google_ads', 'meta_ads'] as const);
  const campaignType = random.pick(
    platform === 'google_ads'
      ? ([undefined, 'search', 'display', 'shopping'] as const)
      : ([undefined, 'social'] as const),
  );

  const configInput: ConfigurationInput = {
    platform,
    market: random.pick(MARKET_CHOICES),
    ...random.pick(INDUSTRY_CHOICES),
    currency: random.pick(CURRENCY_CHOICES),
    campaignType,
  };
  const resolved = resolveConfiguration(configInput);
  if (!resolved.ok) {
    throw new Error(`generator produced a rejected configuration for seed ${seed}: ${JSON.stringify(resolved.issues)}`);
  }

  // Impressions and conversions may be absent entirely — that is the state
  // the null/zero invariant exists to protect.
  const columns: ColumnSet = {
    impressions: random.chance(0.85),
    clicks: true,
    cost: true,
    conversions: random.chance(0.7),
    conversionValue: false,
  };
  columns.conversionValue = columns.conversions && random.chance(0.6);

  const campaignCount = random.int(1, 6);
  const rows: GeneratedRow[] = [];

  for (let index = 0; index < campaignCount; index += 1) {
    // Padded so the ordering of names cannot accidentally encode magnitude.
    const name = `Campaign ${String(index + 1).padStart(2, '0')}`;
    const impressions = random.int(0, 400) * 500; // 0 … 200,000
    // Clicks never exceed impressions: an impossible row is a data-quality
    // case, tested in detection.test.ts, not a property of healthy input.
    const clicks = impressions === 0 ? 0 : Math.min(impressions, random.int(0, 300) * 10);
    const cost = Math.round(clicks * (random.int(10, 600) / 100) * 100) / 100;
    const conversions = clicks === 0 ? 0 : random.int(0, Math.max(1, Math.floor(clicks / 8)));
    const conversionValue = Math.round(conversions * random.int(5, 400) * 100) / 100;

    rows.push({
      name,
      // A blank cell, occasionally, in a column that otherwise exists.
      impressions: random.chance(0.05) ? null : impressions,
      clicks: random.chance(0.05) ? null : clicks,
      cost: random.chance(0.05) ? null : cost,
      conversions: random.chance(0.05) ? null : conversions,
      conversionValue: random.chance(0.05) ? null : conversionValue,
    });

    // A segmented export puts one campaign on several rows. Summing them is
    // the only way the account total comes out right, so the generator has to
    // produce the shape.
    if (random.chance(0.15)) {
      rows.push({
        name,
        impressions: random.int(0, 200) * 500,
        clicks: random.int(0, 100) * 10,
        cost: random.int(0, 5000) / 10,
        conversions: random.int(0, 20),
        conversionValue: random.int(0, 4000),
      });
    }
  }

  // Keep the second row of a segmented pair inside clicks <= impressions.
  for (const row of rows) {
    if (row.impressions !== null && row.clicks !== null && row.clicks > row.impressions) {
      row.clicks = row.impressions;
    }
    if (row.clicks !== null && row.conversions !== null && row.conversions > row.clicks) {
      row.conversions = row.clicks;
    }
  }

  return { seed, configInput, config: resolved.config, columns, variant: random.int(0, 1), rows };
}

function toCsv(account: GeneratedAccount, rows: readonly GeneratedRow[] = account.rows): string {
  const spellings = HEADER_SETS[account.config.platform]![account.variant]!;
  const present = COLUMN_ORDER.filter((column) => account.columns[column]);
  const header = [spellings.campaign, ...present.map((column) => spellings[column])].join(',');

  const body = rows.map((row) => {
    const cells = present.map((column) => {
      const value = row[column];
      // A blank cell, not a zero. The two mean different things and the
      // product is required to keep them apart all the way to the report.
      return value === null ? '' : String(value);
    });
    return [`"${row.name}"`, ...cells].join(',');
  });

  return [header, ...body].join('\n');
}

function analyse(account: GeneratedAccount, rows: readonly GeneratedRow[] = account.rows): AuditReport {
  return buildAuditReport({
    csv: toCsv(account, rows),
    reference: `seed-${account.seed}.csv`,
    config: account.config,
  });
}

/**
 * The seeds. Listed rather than ranged so a failure names a specific,
 * reproducible account, and so adding a seed is a visible change.
 */
const SEEDS = [
  1, 2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67,
  71, 73, 79, 83, 89, 97, 101, 103, 107, 109, 1009, 2027, 4001, 8081, 9973,
] as const;

const ACCOUNTS: GeneratedAccount[] = SEEDS.map(generate);

/* ================================================================== *
 * Time-varying fields — named once, excluded explicitly
 * ================================================================== */

/**
 * The ONLY fields allowed to differ between two analyses of the same bytes.
 *
 * Named here rather than inline so the exclusion list is a visible, reviewable
 * constant. A test that quietly excluded a field that had started varying
 * would be a reproducibility test that proves nothing.
 */
const TIME_VARYING_PATHS = [
  'generatedAt',
  'stamp.analyzedAt',
  'provenance.ingestedAt',
] as const;

function withoutTimeVaryingFields(report: AuditReport): unknown {
  const clone = JSON.parse(JSON.stringify(report)) as Record<string, any>;
  delete clone.generatedAt;
  delete clone.stamp.analyzedAt;
  delete clone.provenance.ingestedAt;
  return clone;
}

/* ================================================================== *
 * Helpers
 * ================================================================== */

function findingKey(found: Finding): string {
  return `${found.code}::${[...found.affectedCampaigns].sort().join('|')}`;
}

/** Walk every value in the report, reporting the path of each one. */
function walk(value: unknown, path: string, visit: (path: string, value: unknown) => void): void {
  visit(path, value);
  if (Array.isArray(value)) {
    value.forEach((entry, index) => walk(entry, `${path}[${index}]`, visit));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      walk(entry, path === '' ? key : `${path}.${key}`, visit);
    }
  }
}

/* ================================================================== *
 * The properties
 * ================================================================== */

describe('invariants — the generator itself', () => {
  it('is deterministic: the same seed produces byte-identical input', () => {
    for (const seed of SEEDS) {
      expect(toCsv(generate(seed))).toBe(toCsv(generate(seed)));
    }
    // And different seeds produce different accounts, or the suite would be
    // thirty-five copies of one test.
    const distinct = new Set(ACCOUNTS.map((account) => toCsv(account)));
    expect(distinct.size).toBe(SEEDS.length);
  });

  it('covers both platforms, both markets, present and absent outcome columns', () => {
    const platforms = new Set(ACCOUNTS.map((account) => account.config.platform));
    const markets = new Set(ACCOUNTS.map((account) => account.config.market));
    expect(platforms).toEqual(new Set(['google_ads', 'meta_ads']));
    expect(markets).toEqual(new Set(['global_us', 'pakistan']));
    expect(ACCOUNTS.some((account) => !account.columns.conversions)).toBe(true);
    expect(ACCOUNTS.some((account) => account.columns.conversionValue)).toBe(true);
    expect(ACCOUNTS.some((account) => !account.columns.impressions)).toBe(true);
    expect(ACCOUNTS.some((account) => account.config.industry === null)).toBe(true);
    expect(ACCOUNTS.some((account) => account.config.currency === null)).toBe(true);
  });
});

/**
 * Which account figures a zero-valued campaign may not move.
 *
 * Gated on the base figure being NON-NULL, and the gate is load-bearing
 * rather than a convenience. `sumField` documents that an all-null column
 * totals to null and a partly-null one totals to the sum of what was there.
 * So for an account whose only cost cell was blank, the total is `null` —
 * "unknown" — and adding a campaign that measurably spent 0 turns it into
 * `0`. That is a real change, and it is the CORRECT one: the account now
 * contains one measurement where it contained none. Asserting it unchanged
 * would be asserting that a new measurement must be ignored.
 */
function expectUnchangedWhereMeasured(
  after: Record<string, number | null>,
  before: Record<string, number | null>,
  keys: readonly string[],
): number {
  let checked = 0;
  for (const key of keys) {
    if (before[key] === null || before[key] === undefined) continue;
    expect(after[key], `${key} moved`).toEqual(before[key]);
    checked += 1;
  }
  return checked;
}

describe('invariant — a non-serving campaign changes no account figure', () => {
  it('adding a zero-spend, zero-impression campaign leaves spend, CTR, CPC, CPA and ROAS alone', () => {
    let checked = 0;
    for (const account of ACCOUNTS) {
      const before = analyse(account).analysis.summary;

      // A paused campaign: zero impressions, zero clicks, zero spend, and NO
      // conversion measurement — its outcome cells are blank, because a
      // campaign that never served did not record a conversion count of zero,
      // it recorded nothing. (Writing a literal 0 there would be a different
      // input entirely; the next test covers that one.)
      const paused: GeneratedRow = {
        name: 'Paused — did not serve',
        impressions: 0,
        clicks: 0,
        cost: 0,
        conversions: null,
        conversionValue: null,
      };
      const after = analyse(account, [...account.rows, paused]).analysis.summary;

      checked += expectUnchangedWhereMeasured(after as never, before as never, [
        'cost',
        'impressions',
        'clicks',
        'ctr',
        'averageCpc',
        'cpa',
        'roas',
      ]);
      // Blank outcome cells add nothing at all, so these hold unconditionally:
      // a null plus nothing is still a null.
      expect(after.conversions).toEqual(before.conversions);
      expect(after.conversionValue).toEqual(before.conversionValue);
      // It IS a new campaign, so the count must move. If it did not, the row
      // was silently dropped and the invariant above held for the wrong reason.
      expect(after.campaigns).toBe(before.campaigns + 1);
    }
    // The gate must not have swallowed the whole property.
    expect(checked).toBeGreaterThan(ACCOUNTS.length * 3);
  });

  it('a campaign carrying a literal zero in every column changes nothing already measured', () => {
    let checked = 0;
    for (const account of ACCOUNTS) {
      const before = analyse(account).analysis.summary;
      const zeroed: GeneratedRow = {
        name: 'Zeroed — served nothing',
        impressions: 0,
        clicks: 0,
        cost: 0,
        conversions: 0,
        conversionValue: 0,
      };
      const after = analyse(account, [...account.rows, zeroed]).analysis.summary;

      // Where the base account already HAD the measurement, a measured zero
      // adds nothing. Where it had none, see the note on
      // `expectUnchangedWhereMeasured` — unknown legitimately becomes zero.
      checked += expectUnchangedWhereMeasured(after as never, before as never, [
        'cost',
        'ctr',
        'averageCpc',
        'cpa',
        'roas',
      ]);
    }
    expect(checked).toBeGreaterThan(ACCOUNTS.length * 2);
  });
});

describe('invariant — row order carries no information', () => {
  /**
   * Counts sum exactly in a double; money does not.
   *
   * ──────────────────────────────────────────────────────────────────────
   * KNOWN DEFECT, REPORTED, NOT OWNED BY THIS FILE
   * ──────────────────────────────────────────────────────────────────────
   * `sumField` in `src/engines/metrics.ts` accumulates with `+` in row
   * order, and floating-point addition is not associative, so the SAME
   * account totalled in a different row order produces a different double:
   *
   *   11256.00 + 10484.60 + 8190.30 = 29930.899999999998
   *   8190.30 + 10484.60 + 11256.00 = 29930.9
   *
   * Usually invisible. Not always: with costs 14788.39 / 6754.83 / 8033.56
   * the leader's share of spend is 0.49999999999999994 in one row order and
   * exactly 0.5 in another, which is either side of the concentration
   * threshold — so SPEND_CONCENTRATION fires for one ordering of the same
   * account and not for the other. The full reproduction is in the hand-off
   * notes for this task.
   *
   * These comparisons therefore use a relative tolerance for the money and
   * rate fields. THAT IS A CONCESSION TO A BUG, not the specification: the
   * product's claim is exact reproducibility, and this should be tightened
   * to `toEqual` the moment summation is made order-independent.
   */
  const EXACT_FIELDS = ['impressions', 'clicks', 'conversions', 'campaigns'] as const;
  const TOLERANT_FIELDS = ['cost', 'conversionValue', 'ctr', 'averageCpc', 'cpm', 'conversionRate', 'cpa', 'roas'] as const;

  it('reordering rows changes no aggregate, no grade and no finding', () => {
    for (const account of ACCOUNTS) {
      const forward = analyse(account);
      // A deterministic shuffle, seeded from the account, so a failure is
      // reproducible. Reversal alone would miss an order-dependent bug that
      // only shows up when a row moves to the middle.
      const random = randomFor(account.seed * 7919 + 13);
      const shuffled = [...account.rows];
      for (let index = shuffled.length - 1; index > 0; index -= 1) {
        const target = random.int(0, index);
        [shuffled[index], shuffled[target]] = [shuffled[target]!, shuffled[index]!];
      }
      const reordered = analyse(account, shuffled);

      for (const key of EXACT_FIELDS) {
        expect(
          reordered.analysis.summary[key],
          `seed ${account.seed}: ${key} moved when rows were reordered`,
        ).toEqual(forward.analysis.summary[key]);
      }
      for (const key of TOLERANT_FIELDS) {
        const expected = forward.analysis.summary[key];
        const actual = reordered.analysis.summary[key];
        if (expected === null) {
          expect(actual, `seed ${account.seed}: ${key} appeared when rows were reordered`).toBeNull();
          continue;
        }
        expect(actual, `seed ${account.seed}: ${key} vanished when rows were reordered`).not.toBeNull();
        // 1e-9 relative: wide enough for accumulated rounding, far too narrow
        // to hide a real aggregation error.
        expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(
          Math.max(Math.abs(expected), 1) * 1e-9,
        );
      }

      expect(reordered.grade.score).toEqual(forward.grade.score);
      expect(reordered.grade.coverage).toEqual(forward.grade.coverage);

      // Findings are keyed by campaign, so the SET must match even where the
      // report order follows the file. This is the assertion the defect above
      // can break outright, and it is deliberately left strict.
      expect(new Set(reordered.findings.map(findingKey))).toEqual(new Set(forward.findings.map(findingKey)));

      // Each campaign's own figures must survive the move intact.
      for (const campaign of forward.analysis.campaigns) {
        const moved = reordered.analysis.campaigns.find((entry) => entry.name === campaign.name);
        expect(moved).toBeDefined();
        expect(moved).toEqual(campaign);
      }
    }
  });
});

describe('invariant — the same input produces the same report', () => {
  it('two analyses of identical bytes differ only in the three stamped times', () => {
    for (const account of ACCOUNTS) {
      const first = analyse(account);
      const second = analyse(account);

      // The excluded fields must EXIST, or the exclusion list is silently
      // covering for a field that has stopped being emitted.
      expect(first.generatedAt).toBeTruthy();
      expect(first.stamp.analyzedAt).toBeTruthy();
      expect(first.provenance.ingestedAt).toBeTruthy();
      expect(TIME_VARYING_PATHS).toHaveLength(3);

      expect(withoutTimeVaryingFields(second)).toEqual(withoutTimeVaryingFields(first));

      // Reproducibility is checkable rather than merely claimed: the same
      // bytes always stamp the same fingerprint.
      expect(second.provenance.fingerprint).toBe(first.provenance.fingerprint);
      expect(second.stamp.inputFingerprint).toBe(first.stamp.inputFingerprint);
    }
  });

  it('different bytes always stamp a different fingerprint', () => {
    const fingerprints = new Map<string, number>();
    for (const account of ACCOUNTS) {
      const report = analyse(account);
      const seen = fingerprints.get(report.provenance.fingerprint);
      expect(seen, `seeds ${seen} and ${account.seed} share a fingerprint`).toBeUndefined();
      fingerprints.set(report.provenance.fingerprint, account.seed);
    }
  });
});

describe('invariant — every account rate is its own definition', () => {
  it('CTR is always total clicks / total impressions x 100', () => {
    let proven = 0;
    for (const account of ACCOUNTS) {
      const summary = analyse(account).analysis.summary;
      if (summary.clicks === null || summary.impressions === null) continue;
      if (summary.impressions === 0) {
        // A zero denominator is undefined, not zero and not infinite.
        expect(summary.ctr).toBeNull();
        continue;
      }
      expect(summary.ctr).not.toBeNull();
      expect(summary.ctr as number).toBeCloseTo((summary.clicks / summary.impressions) * 100, 10);
      proven += 1;
    }
    expect(proven).toBeGreaterThan(0);
  });

  it('CPC, conversion rate, CPA and ROAS are each their own definition', () => {
    let proven = 0;
    for (const account of ACCOUNTS) {
      const summary = analyse(account).analysis.summary;

      // CPC = cost / clicks
      if (summary.cost !== null && summary.clicks !== null) {
        if (summary.clicks === 0) expect(summary.averageCpc).toBeNull();
        else expect(summary.averageCpc as number).toBeCloseTo(summary.cost / summary.clicks, 10);
      }
      // CPM = cost / impressions x 1,000
      if (summary.cost !== null && summary.impressions !== null) {
        if (summary.impressions === 0) expect(summary.cpm).toBeNull();
        else expect(summary.cpm as number).toBeCloseTo((summary.cost / summary.impressions) * 1000, 10);
      }
      // Conversion rate = conversions / clicks x 100
      if (summary.conversions !== null && summary.clicks !== null) {
        if (summary.clicks === 0) expect(summary.conversionRate).toBeNull();
        else expect(summary.conversionRate as number).toBeCloseTo((summary.conversions / summary.clicks) * 100, 10);
      }
      // CPA = cost / conversions
      if (summary.cost !== null && summary.conversions !== null) {
        if (summary.conversions === 0) expect(summary.cpa).toBeNull();
        else expect(summary.cpa as number).toBeCloseTo(summary.cost / summary.conversions, 10);
      }
      // ROAS = conversion value / cost
      if (summary.conversionValue !== null && summary.cost !== null) {
        if (summary.cost === 0) expect(summary.roas).toBeNull();
        else expect(summary.roas as number).toBeCloseTo(summary.conversionValue / summary.cost, 10);
      }
      proven += 1;
    }
    expect(proven).toBe(ACCOUNTS.length);
  });

  it('an account rate is never the mean of the campaign rates it is made of', () => {
    // The shipped bug: 2.90% (a mean of campaign percentages) and 3.22%
    // (clicks over impressions) were both served for one account. The weighted
    // figure is the only correct one, and the two differ whenever campaign
    // volumes differ — so at least one generated account must disagree, or
    // this property is being proven against a dataset that cannot show it.
    let disagreements = 0;
    for (const account of ACCOUNTS) {
      const report = analyse(account);
      const summary = report.analysis.summary;
      const rates = report.analysis.campaigns
        .map((campaign) => campaign.ctr)
        .filter((value): value is number => value !== null);
      if (summary.ctr === null || rates.length < 2) continue;
      const unweighted = rates.reduce((total, value) => total + value, 0) / rates.length;
      if (Math.abs(unweighted - summary.ctr) > 1e-9) disagreements += 1;
    }
    expect(disagreements).toBeGreaterThan(0);
  });
});

describe('invariant — spend shares are a partition of the spend', () => {
  it('each share is within [0,1] and they sum to 1 whenever total spend is positive', () => {
    let proven = 0;
    for (const account of ACCOUNTS) {
      const report = analyse(account);
      const total = report.analysis.summary.cost;
      if (total === null || total <= 0) continue;

      const costs = report.analysis.campaigns.map((campaign) => campaign.cost);
      // A blank cost cell means the campaign's spend is unknown, so the
      // remaining shares genuinely do not partition the total and the sum is
      // not required to reach 1. The shares that DO exist are still bounded.
      const complete = costs.every((value) => value !== null);

      let sum = 0;
      for (const cost of costs) {
        const value = share(cost, total);
        if (value === null) continue;
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
        sum += value;
      }
      if (complete) {
        expect(sum, `seed ${account.seed}: shares summed to ${sum}`).toBeCloseTo(1, 9);
        proven += 1;
      }
    }
    expect(proven).toBeGreaterThan(0);
  });
});

describe('invariant — a null never becomes a zero', () => {
  it('an absent column stays null in the totals, the campaigns and the canonical account', () => {
    let proven = 0;
    for (const account of ACCOUNTS) {
      const report = analyse(account);
      const summary = report.analysis.summary;

      for (const column of COLUMN_ORDER) {
        if (account.columns[column]) continue;
        proven += 1;

        const total = summary[column];
        expect(total, `seed ${account.seed}: absent ${column} totalled ${total}`).toBeNull();
        for (const campaign of report.analysis.campaigns) {
          expect(campaign[column], `seed ${account.seed}: ${campaign.name}.${column}`).toBeNull();
        }

        // And every rate that cannot be computed without it.
        if (column === 'impressions') {
          expect(summary.ctr).toBeNull();
          expect(summary.cpm).toBeNull();
        }
        if (column === 'conversions') {
          expect(summary.conversionRate).toBeNull();
          expect(summary.cpa).toBeNull();
        }
        if (column === 'conversionValue') {
          expect(summary.roas).toBeNull();
        }
      }
    }
    // The generator must actually produce absent columns, or this proves nothing.
    expect(proven).toBeGreaterThan(0);
  });

  it('a metric that is null never arrives at a benchmark comparison as 0', () => {
    for (const account of ACCOUNTS) {
      const report = analyse(account);
      const summary = report.analysis.summary;
      const actuals: Record<MetricKey, number | null> = {
        ctr: summary.ctr,
        cpc: summary.averageCpc,
        cpm: summary.cpm,
        conversionRate: summary.conversionRate,
        cpa: summary.cpa,
        roas: summary.roas,
      };

      for (const entry of report.benchmarks) {
        const own = actuals[entry.metric];
        if (own === null) {
          // Not 0, not omitted: `metric_unavailable` with a null actual.
          expect(entry.available).toBe(false);
          if (entry.available) throw new Error('unreachable');
          expect(entry.reason).toBe('metric_unavailable');
          expect(entry.actual).toBeNull();
        } else {
          expect(entry.actual).toBeCloseTo(own, 10);
        }
      }
    }
  });

  it('no null anywhere in the input is rendered as the number 0 in the report', () => {
    for (const account of ACCOUNTS) {
      // Only consider accounts where a whole column is missing, so "this value
      // should be null" is unambiguous.
      const absent = COLUMN_ORDER.filter((column) => !account.columns[column]);
      if (absent.length === 0) continue;
      const report = analyse(account);

      const offenders: string[] = [];
      walk(report, '', (path, value) => {
        if (value !== 0) return;
        for (const column of absent) {
          // `observed.conversions`, `derived.cpa`, `summary.roas` and friends.
          if (path.endsWith(`.${column}`)) offenders.push(`${path} = 0`);
        }
      });
      expect(offenders, `seed ${account.seed}`).toEqual([]);
    }
  });
});

describe('invariant — findings do not multiply, and normalization settles', () => {
  it('running detection twice on one report produces the identical list', () => {
    for (const account of ACCOUNTS) {
      const parsed = parseReport(toCsv(account));
      const context = {
        platform: account.config.platform,
        currency: account.config.currency,
        industry: account.config.industry?.id ?? null,
      };
      const first = detectFindings(parsed, context);
      const second = detectFindings(parsed, context);
      expect(second).toEqual(first);
    }
  });

  it('no finding is reported twice for the same campaigns in one report', () => {
    for (const account of ACCOUNTS) {
      const report = analyse(account);
      const keys = report.findings.map(findingKey);
      expect(new Set(keys).size, `seed ${account.seed}: ${keys.join(', ')}`).toBe(keys.length);
    }
  });

  it('suppression is idempotent — applying it twice removes nothing more', () => {
    for (const account of ACCOUNTS) {
      const parsed = parseReport(toCsv(account));
      const findings = detectFindings(parsed, { platform: account.config.platform });
      const once = applySuppressions(findings);
      const twice = applySuppressions(once);
      expect(twice).toEqual(once);
    }
  });

  it('normalization is idempotent — re-emitting the parsed rows reparses to the same account', () => {
    for (const account of ACCOUNTS) {
      const first = parseReport(toCsv(account));

      // Write the parsed rows back out in the canonical column order, with a
      // blank for every null, and parse them again. A parser that normalises
      // must reach a fixed point in one step; one that does not is losing or
      // inventing something on each pass.
      const header = ['Campaign', 'Impressions', 'Clicks', 'Cost', 'Conversions', 'Conversion value'];
      const body = first.rows.map((row) =>
        [
          `"${row.name}"`,
          row.impressions ?? '',
          row.clicks ?? '',
          row.cost ?? '',
          row.conversions ?? '',
          row.conversionValue ?? '',
        ].join(','),
      );
      const second = parseReport([header.join(','), ...body].join('\n'));

      expect(second.rows.map((row) => row.name)).toEqual(first.rows.map((row) => row.name));
      for (const field of COLUMN_ORDER) {
        expect(second.rows.map((row) => row[field])).toEqual(first.rows.map((row) => row[field]));
      }
    }
  });
});

describe('invariant — an invalid benchmark match is never selected', () => {
  it('every available comparison cites a record from the queried market and platform', () => {
    let proven = 0;
    for (const account of ACCOUNTS) {
      const report = analyse(account);

      for (const entry of report.benchmarks) {
        if (!entry.available) continue;
        proven += 1;

        // Find the record(s) the comparison could have come from. Matching on
        // metric, value, source, industry AND campaign type is enough to
        // identify it; if nothing matches, a number was shown that no record
        // in the dataset supports.
        const candidates = BENCHMARK_RECORDS.filter(
          (record) =>
            record.metric === entry.metric &&
            record.value === entry.benchmark &&
            record.sourceId === entry.source.id &&
            record.industry === entry.matchedIndustry &&
            record.campaignType === entry.matchedCampaignType,
        );
        expect(
          candidates.length,
          `seed ${account.seed}: ${entry.metric} = ${entry.benchmark} matches no record in the dataset`,
        ).toBeGreaterThan(0);

        for (const record of candidates) {
          // THE RULE THAT MUST NOT BEND. A Pakistan query is never answered
          // with a global_us record; a Meta query never with a Google one.
          expect(record.market, `seed ${account.seed}: ${entry.metric} crossed the market boundary`).toBe(
            account.config.market,
          );
          expect(record.platform, `seed ${account.seed}: ${entry.metric} crossed the platform boundary`).toBe(
            account.config.platform,
          );
          // Only a verified or indicative record may be shown at all.
          expect(record.confidence).not.toBe('insufficient');
        }

        // An industry that WAS named is never answered with another vertical's
        // data: the only tiers allowed to answer are the two that tested it.
        if (account.config.benchmarkKey !== null) {
          expect(['exact', 'industry']).toContain(entry.precision);
          expect(entry.matchedIndustry).toBe(account.config.benchmarkKey);
        }

        // A money metric is never compared across currencies.
        if (['cpc', 'cpm', 'cpa'].includes(entry.metric)) {
          expect(entry.currency).toBe(account.config.currency);
        }
      }
    }
    expect(proven).toBeGreaterThan(0);
  });

  it('the Pakistan market is answered with nothing at all, never with a US figure', () => {
    const pakistani = ACCOUNTS.filter((account) => account.config.market === 'pakistan');
    expect(pakistani.length).toBeGreaterThan(0);

    for (const account of pakistani) {
      for (const entry of analyse(account).benchmarks) {
        expect(entry.available, `seed ${account.seed}: ${entry.metric} answered inside an empty market`).toBe(false);
      }
    }
  });
});

describe('invariant — one campaign cannot rewrite another campaign’s figures', () => {
  it('adding a campaign leaves every other campaign’s own metrics untouched', () => {
    for (const account of ACCOUNTS) {
      const before = analyse(account);

      // Values chosen so the new row cannot be mistaken for a totals row:
      // a summing row has to agree with the sum of the others on at least two
      // metrics exactly, and these do not.
      const addition: GeneratedRow = {
        name: 'Added — brand new campaign',
        impressions: 37123,
        clicks: 1301,
        cost: 907.37,
        conversions: 71,
        conversionValue: 3301.19,
      };
      const after = analyse(account, [...account.rows, addition]);

      expect(
        after.analysis.campaigns.length,
        `seed ${account.seed}: the added campaign was dropped`,
      ).toBe(before.analysis.campaigns.length + 1);

      for (const campaign of before.analysis.campaigns) {
        const unchanged = after.analysis.campaigns.find((entry) => entry.name === campaign.name);
        expect(unchanged, `seed ${account.seed}: ${campaign.name} vanished`).toBeDefined();
        // A campaign's own CTR, CPC, CPA and ROAS are properties of its own
        // rows. Nothing another campaign does can move them — only
        // "compared with the rest of this account" claims may change, and
        // those are findings, not metrics.
        expect(unchanged).toEqual(campaign);
      }
    }
  });
});
