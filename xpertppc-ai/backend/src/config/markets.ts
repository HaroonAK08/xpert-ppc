/**
 * Markets.
 *
 * A market is a research boundary, not a shipping address. Benchmark records
 * never cross it, so adding one here without data does not make comparisons
 * appear — it makes the absence describable, which is the point.
 *
 * NOTE THE ABSENCE: a market carries no default currency. A Pakistani agency
 * reporting in USD is ordinary, and a Pakistani agency reporting in PKR is
 * ordinary. Inferring one from the other would put the wrong unit on every
 * cost figure in the report.
 */

export const MARKETS = ['global_us', 'pakistan'] as const;
export type Market = (typeof MARKETS)[number];

export type BenchmarkCoverage = 'full' | 'partial' | 'none';

export type MarketDefinition = {
  id: Market;
  label: string;
  /** Shown next to the selector so the label is not read as a promise. */
  description: string;
  coverage: BenchmarkCoverage;
  /** Required when coverage is `none`. Explains the gap in the user's words. */
  unavailableReason: string | null;
};

export const MARKET_DEFINITIONS: readonly MarketDefinition[] = [
  {
    id: 'global_us',
    label: 'Global / US',
    // Named for what the data actually is. Most published benchmark research
    // is US-collected, and calling it "global" would misrepresent its sample.
    description: 'Benchmarks collected from US advertisers. Treat them as a reference point, not a local average.',
    coverage: 'full',
    unavailableReason: null,
  },
  {
    id: 'pakistan',
    label: 'Pakistan',
    description: 'Your own figures, findings and recommendations are calculated normally. Industry comparison is unavailable.',
    coverage: 'none',
    unavailableReason:
      'No published Pakistan benchmark met the evidence bar. The one source with a disclosed method states its own figures are a modeled aggregate rather than measured data, and the remaining published ranges disagree with each other by two orders of magnitude. Showing a US figure under a Pakistan heading would be worse than showing nothing.',
  },
];

const MARKET_BY_ID = new Map(MARKET_DEFINITIONS.map((market) => [market.id, market]));

export function findMarket(id: string | null | undefined): MarketDefinition | null {
  return typeof id === 'string' ? MARKET_BY_ID.get(id as Market) ?? null : null;
}

export function isKnownMarket(id: string | null | undefined): id is Market {
  return findMarket(id) !== null;
}
