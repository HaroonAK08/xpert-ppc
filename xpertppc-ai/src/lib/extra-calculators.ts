export type CitationInput = { listed: number; total: number };
export type CitationResult = { coverage: number | null; missing: number };

export function citationCoverage({ listed, total }: CitationInput): CitationResult {
  if (total <= 0 || listed < 0 || listed > total) return { coverage: null, missing: 0 };
  return { coverage: (listed / total) * 100, missing: total - listed };
}

export type GrowthInput = { followers: number; postsPerWeek: number; growthPerPost: number; months: number };
export type GrowthPoint = { month: number; followers: number };

/** Compounds a constant gain per post. An estimate of the posting rate, not a forecast of real growth. */
export function followerGrowth(input: GrowthInput): GrowthPoint[] {
  const points: GrowthPoint[] = [];
  let followers = input.followers;
  for (let month = 1; month <= input.months; month += 1) {
    followers += input.postsPerWeek * 4.3 * (input.growthPerPost / 100) * followers;
    points.push({ month, followers: Math.round(followers) });
  }
  return points;
}

export type FrequencyInput = { channels: number; timesPerWeek: number };
export type FrequencyResult = { perWeek: number; perMonth: number };

export function frequencyCap({ channels, timesPerWeek }: FrequencyInput): FrequencyResult {
  const perWeek = channels * timesPerWeek;
  return { perWeek, perMonth: perWeek * 4.3 };
}

export type EmailRoiInput = { listSize: number; campaignsPerMonth: number; openRate: number; clickRate: number; conversionRate: number; revenuePerConversion: number };
export type EmailRoiResult = { opens: number; clicks: number; conversions: number; monthlyRevenue: number; annualRevenue: number };

export function emailRoi(input: EmailRoiInput): EmailRoiResult {
  const opens = input.listSize * input.campaignsPerMonth * (input.openRate / 100);
  const clicks = opens * (input.clickRate / 100);
  const conversions = clicks * (input.conversionRate / 100);
  const monthlyRevenue = conversions * input.revenuePerConversion;
  return { opens, clicks, conversions, monthlyRevenue, annualRevenue: monthlyRevenue * 12 };
}

export type ReferralInput = { customers: number; participation: number; referralsEach: number; conversionRate: number; rewardCost: number; customerValue: number };
export type ReferralResult = { newCustomers: number; cost: number; acquisitionCost: number | null; value: number; paybackMonths: number | null };

export function referralRoi(input: ReferralInput): ReferralResult {
  const newCustomers = input.customers * (input.participation / 100) * input.referralsEach * (input.conversionRate / 100);
  const cost = newCustomers * input.rewardCost;
  const value = newCustomers * input.customerValue;
  const monthlyGain = value - cost;
  return {
    newCustomers,
    cost,
    acquisitionCost: newCustomers > 0 ? cost / newCustomers : null,
    value,
    paybackMonths: monthlyGain > 0 ? cost / monthlyGain : null,
  };
}

export type Tactic = { name: string; budget: number; hours: number; expectedRevenue: number };

export function rankTactics(tactics: Tactic[]): (Tactic & { roas: number | null; returnPerHour: number | null })[] {
  return tactics
    .map((tactic) => ({
      ...tactic,
      roas: tactic.budget > 0 ? tactic.expectedRevenue / tactic.budget : null,
      returnPerHour: tactic.hours > 0 ? tactic.expectedRevenue / tactic.hours : null,
    }))
    .sort((a, b) => (b.roas ?? 0) - (a.roas ?? 0));
}

const SPAM_WORDS = ['free', 'winner', 'guarantee', 'act now', 'limited time', 'click here', 'buy now', 'cash', 'urgent', 'no obligation'];

export type SubjectResult = { length: number; lengthNote: string; spamHits: string[]; score: number };

export function testSubject(line: string): SubjectResult {
  const length = line.trim().length;
  const lengthNote = length === 0 ? 'Enter a subject line.' : length < 20 ? 'Short. It may not say enough to earn the open.' : length <= 50 ? 'A good length for most inboxes.' : 'Long. Many inboxes will cut it off.';
  const lower = line.toLowerCase();
  const spamHits = SPAM_WORDS.filter((word) => lower.includes(word));
  const score = Math.max(0, 100 - spamHits.length * 20 - (length > 60 ? 20 : 0) - (length > 0 && length < 15 ? 15 : 0));
  return { length, lengthNote, spamHits, score };
}

export type Swot = { strengths: string; weaknesses: string; opportunities: string; threats: string };
export type TowsRow = { pair: string; strategy: string };

export function towsMatrix(swot: Swot): TowsRow[] {
  return [
    { pair: 'Strengths × Opportunities', strategy: `Use ${label(swot.strengths)} to capture ${label(swot.opportunities)}.` },
    { pair: 'Weaknesses × Opportunities', strategy: `Shore up ${label(swot.weaknesses)} so you can act on ${label(swot.opportunities)}.` },
    { pair: 'Strengths × Threats', strategy: `Lean on ${label(swot.strengths)} to reduce the impact of ${label(swot.threats)}.` },
    { pair: 'Weaknesses × Threats', strategy: `Limit exposure where ${label(swot.weaknesses)} meets ${label(swot.threats)}.` },
  ];
}

export function callToActions(offer: string, tone: string): string[] {
  const item = offer.trim() || 'it';
  const sets: Record<string, string[]> = {
    direct: [`Get ${item}`, `Start with ${item}`, `Claim ${item} today`, `See ${item} in action`, `Try ${item} free`, `Book ${item} now`],
    friendly: [`Take a look at ${item}`, `See how ${item} fits`, `Give ${item} a try`, `Let us show you ${item}`, `Find out about ${item}`, `${item} might be what you need`],
    urgent: [`Get ${item} before it ends`, `Last chance for ${item}`, `Claim ${item} today`, `Do not miss ${item}`, `Reserve ${item} now`, `${item} closes soon`],
  };
  return sets[tone] ?? sets.direct;
}

function label(value: string): string {
  const first = value.split(/[,\n]/)[0]?.trim();
  return first ? first.toLowerCase() : 'what you entered';
}

export type PlatformPick = { name: string; reason: string };

export function pickPlatforms(goal: string, audience: string, content: string): PlatformPick[] {
  const picks: PlatformPick[] = [];
  if (goal === 'leads' || audience === 'businesses') picks.push({ name: 'LinkedIn', reason: 'Best fit when the buyer is a business and the goal is a lead.' });
  if (goal === 'sales') picks.push({ name: 'Facebook and Instagram', reason: 'Broad reach with shopping and retargeting for direct sales.' });
  if (content === 'video' || audience === 'young') picks.push({ name: 'TikTok', reason: 'Short video is where a younger audience spends time.' });
  if (goal === 'awareness') picks.push({ name: 'Instagram', reason: 'Visual reach for getting a name in front of more people.' });
  if (picks.length === 0) picks.push({ name: 'Facebook', reason: 'The widest default audience when the goal is still broad.' });
  return picks;
}

export type Cadence = { day: string; post: string };

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function postingCadence(postsPerWeek: number, content: string): Cadence[] {
  const count = Math.min(Math.max(Math.round(postsPerWeek), 1), 7);
  const step = Math.floor(7 / count);
  return Array.from({ length: count }, (_, index) => ({
    day: DAYS[(index * step) % 7],
    post: index % 2 === 0 ? content : 'A proof post: a result, a review, or a behind-the-scenes note.',
  }));
}
