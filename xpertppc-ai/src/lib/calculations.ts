export type RoasInput = {
  adSpend: number;
  revenue: number;
  conversions: number;
  averageOrderValue: number | null;
  extraCosts: number;
};

export type RoasResult = {
  roas: number | null;
  roiPercent: number | null;
  totalInvestment: number;
  costPerConversion: number | null;
  revenuePerConversion: number | null;
  profit: number;
};

export function roasMetrics(input: RoasInput): RoasResult {
  const { adSpend, revenue, conversions, extraCosts } = input;
  const totalInvestment = adSpend + extraCosts;
  return {
    roas: adSpend > 0 ? revenue / adSpend : null,
    roiPercent: totalInvestment > 0 ? ((revenue - totalInvestment) / totalInvestment) * 100 : null,
    totalInvestment,
    costPerConversion: conversions > 0 ? adSpend / conversions : null,
    revenuePerConversion: conversions > 0 ? revenue / conversions : null,
    profit: revenue - totalInvestment,
  };
}

export type UtmInput = {
  url: string;
  source: string;
  medium: string;
  campaign: string;
  term: string;
  content: string;
};

/** Builds a tracked URL, keeping any query string the destination already has. */
export function buildUtm(input: UtmInput): string {
  const base = new URL(input.url);
  const params: [string, string][] = [
    ['utm_source', input.source],
    ['utm_medium', input.medium],
    ['utm_campaign', input.campaign],
    ['utm_term', input.term],
    ['utm_content', input.content],
  ];
  for (const [key, value] of params) {
    const trimmed = value.trim();
    if (trimmed) base.searchParams.set(key, trimmed);
  }
  return base.toString();
}
