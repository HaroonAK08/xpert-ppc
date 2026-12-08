/**
 * Recommendation engine.
 *
 * Turns findings (produced elsewhere, from the user's own CSV) into advice.
 *
 * The rule this file exists to enforce: a campaign-level export cannot
 * establish root cause. Every recommendation says what to INVESTIGATE and
 * names what the file could not see. It never asserts why something happened,
 * and `expectedOutcome` is qualitative only — predicting "+2% CTR" from a
 * campaign-level CSV would be fabrication, so no number appears there at all.
 *
 * Rules are data: `RECOMMENDATION_LIBRARY` is keyed by finding code, and the
 * builder below is a generic pipeline over it, not a chain of if-statements.
 *
 * Four mechanisms carry that rule:
 *
 *   1. `PlatformText` — every piece of copy is either shared or written once
 *      per platform. There is no shared pool of advice to draw the wrong
 *      sentence from, and a Meta reader is never shown a Google metric name.
 *   2. The platform vocabulary guard — text handed to us by the detection
 *      engine is checked before it is printed. A recommendation does not
 *      trust what it is given.
 *   3. Business-model awareness — the industry decides whether "a conversion"
 *      most likely means a sale, an enquiry or a phone call, and the copy
 *      stops assuming. It never produces an industry-specific number.
 *   4. Stated firmness — every recommendation carries a computed `confidence`
 *      and a `requiredNextData` list. The first says how much weight the
 *      evidence underneath actually carries; the second names the file or
 *      figure that would settle it. Hedging the sentence tells the reader
 *      nothing they can act on; naming the missing data does.
 */

import {
  INDUSTRY_DEFINITIONS,
  isKnownPlatform,
  resolveIndustryId,
  type Platform,
} from '../config';
import type {
  Confidence,
  Evidence,
  Finding,
  Priority,
  Recommendation,
  Severity,
  ThresholdKind,
} from '../contracts/audit';

/* ---------------------------------------------------------------- *
 * Context
 * ---------------------------------------------------------------- */

export type RecommendationContext = {
  /** Google and Meta advice is kept strictly apart. */
  platform: Platform;
  /** Null when the export did not state one. Never guessed. */
  currency?: string | null;
  /** Canonical industry id, alias or subcategory id. Null when none chosen. */
  industry?: string | null;
  /**
   * The subcategory, where the taxonomy requires one. A dealership and a
   * workshop are both "Automotive" and do not convert the same way, so the
   * more specific answer wins when it is present.
   */
  subcategory?: string | null;
  reportingPeriod?: string | null;
  /** How many individual evidence rows one recommendation may carry. */
  maxEvidenceItems?: number;
  /** How many campaign names are listed by name before summarising. */
  maxNamedCampaigns?: number;
};

/* ---------------------------------------------------------------- *
 * Platform-scoped copy
 * ---------------------------------------------------------------- */

/**
 * A sentence that is either the same on both platforms, or written out once
 * for each.
 *
 * This replaces the old arrangement where a shared base string was patched by
 * optional per-platform overrides. Under that arrangement forgetting an
 * override was silent: `LOW_CONVERSION_RATE_VS_ACCOUNT` shipped "conversion
 * rate" and "convert a far smaller share of their clicks" to Meta readers,
 * who have no such column, while the neighbouring definitions overrode both
 * correctly. Making the split explicit means a missing dialect is a type
 * error rather than a quietly wrong report.
 */
export type PlatformText = string | Readonly<Record<Platform, string>>;

export function resolvePlatformText(text: PlatformText, platform: Platform): string {
  return typeof text === 'string' ? text : text[platform];
}

/* ---------------------------------------------------------------- *
 * The platform vocabulary guard
 * ---------------------------------------------------------------- */

/**
 * Vocabulary that belongs to exactly one platform, keyed by the platform it
 * must NOT appear in.
 *
 * These exist because limitations written by the detection engine are copied
 * into the recommendation verbatim. Detection is a separate engine with its
 * own release cycle; a sentence that was correct when it was written there
 * can become wrong the moment it is handed to a Meta report. Telling a Meta
 * advertiser to read their Quality Score is not a cosmetic slip — it is advice
 * they cannot act on, printed under our name.
 */
export const FOREIGN_PLATFORM_TERMS: Readonly<Record<Platform, readonly RegExp[]>> = {
  // Google-only vocabulary. None of this exists in Ads Manager.
  meta_ads: [
    /\bquality score\b/i,
    /\bsearch terms?\b/i,
    /\bnegative keywords?\b/i,
    /\bkeywords?\b/i,
    /\bkeyword intent\b/i,
    /\bmatch type/i,
    /\bad strength\b/i,
    /\bimpression share\b/i,
    /\bad groups?\b/i,
    /\bperformance max\b/i,
    /\bdisplay network\b/i,
    /\bresponsive search ad/i,
  ],
  // Meta-only vocabulary. None of this exists in Google Ads.
  google_ads: [
    /\bcreative fatigue\b/i,
    /\baudience overlap\b/i,
    /\bpixel\b/i,
    /\bconversions api\b/i,
    /\bads manager\b/i,
    /\bad sets?\b/i,
    /\blink ctr\b/i,
    /\bplacements?\b/i,
    /\bfrequency\b/i,
    /\breels?\b/i,
    /\bstories\b/i,
  ],
};

/**
 * Metric names that mean something different, or nothing at all, on the other
 * platform. Separate from the list above because these are judged only on copy
 * this file owns — titles, problems, outcomes and actions — where the right
 * answer is to write the other dialect, not to delete the sentence.
 *
 * "Conversions API" is a product name, not the metric, hence the lookahead.
 * Naming the other platform's metric in order to contrast the two is allowed,
 * hence the lookbehind on click-through rate.
 */
export const FOREIGN_METRIC_NAMES: Readonly<Record<Platform, readonly RegExp[]>> = {
  meta_ads: [
    /\bconversions\b(?!\s+api)/i,
    /\bcost per conversion\b/i,
    /\bconversion rate\b/i,
    /(?<!link |google ads )\bclick-through rate\b/i,
  ],
  google_ads: [/\bcost per result\b/i, /\bresults column\b/i, /\blink clicks?\b/i],
};

export type VocabularyMode = 'throw' | 'drop';

export type VocabularyViolation = {
  platform: Platform;
  /** Which recommendation was being assembled. */
  recommendationCode: string;
  /** Where the text came from: a library field, or the finding code. */
  source: string;
  term: string;
  text: string;
};

/**
 * `throw` under a test runner, `drop` everywhere else, and the asymmetry is
 * deliberate.
 *
 * Dropping in production is the lesser harm: a user whose report is missing
 * one caveat is worse off than one whose report is complete, and far better
 * off than one who gets an error page, or Meta advice telling them to check a
 * Quality Score that does not exist. But dropping is also exactly how this
 * class of defect survives — nothing in the output says a sentence was
 * removed. So in a test run the same guard throws, which is what makes it a
 * guard rather than a filter that hides the bug it was added to catch.
 */
function defaultVocabularyMode(): VocabularyMode {
  const env = typeof process !== 'undefined' ? process.env : undefined;
  return env?.VITEST || env?.NODE_ENV === 'test' ? 'throw' : 'drop';
}

let vocabularyMode: VocabularyMode = defaultVocabularyMode();

/** Returns the previous mode so a test can restore it. */
export function setVocabularyMode(mode: VocabularyMode): VocabularyMode {
  const previous = vocabularyMode;
  vocabularyMode = mode;
  return previous;
}

export function getVocabularyMode(): VocabularyMode {
  return vocabularyMode;
}

const MAX_RECORDED_VIOLATIONS = 50;
const recordedViolations: VocabularyViolation[] = [];

/**
 * What the guard dropped, most recent last and bounded so a long-running
 * process cannot grow a leak out of it. Production drops rather than throws;
 * this is how an operator finds out that it did.
 */
export function recentVocabularyViolations(): readonly VocabularyViolation[] {
  return [...recordedViolations];
}

export function clearVocabularyViolations(): void {
  recordedViolations.length = 0;
}

function foreignTermIn(patterns: readonly RegExp[], text: string): string | null {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) return match[0];
  }
  return null;
}

/**
 * Returns the offending term, or null. Exported so the detection engine and
 * the test suite can ask the same question this builder asks.
 */
export function foreignPlatformTerm(platform: Platform, text: string): string | null {
  return foreignTermIn(FOREIGN_PLATFORM_TERMS[platform] ?? [], text);
}

export function foreignMetricName(platform: Platform, text: string): string | null {
  return foreignTermIn(FOREIGN_METRIC_NAMES[platform] ?? [], text);
}

function reportViolation(violation: VocabularyViolation): void {
  if (vocabularyMode === 'throw') {
    throw new Error(
      `${violation.recommendationCode}: ${violation.platform} copy from ${violation.source} carries the other platform's vocabulary ("${violation.term}"): ${violation.text}`,
    );
  }
  recordedViolations.push(violation);
  if (recordedViolations.length > MAX_RECORDED_VIOLATIONS) recordedViolations.shift();
}

/** True when the text is safe to print for this platform. */
function passesVocabularyGuard(
  platform: Platform,
  text: string,
  recommendationCode: string,
  source: string,
  checkMetricNames: boolean,
): boolean {
  const term = foreignPlatformTerm(platform, text) ?? (checkMetricNames ? foreignMetricName(platform, text) : null);
  if (!term) return true;
  reportViolation({ platform, recommendationCode, source, term, text });
  return false;
}

/* ---------------------------------------------------------------- *
 * Business model
 * ---------------------------------------------------------------- */

/**
 * How a business in this industry most likely turns a click into an outcome.
 *
 * This is the ONLY industry-specific thing this engine claims, and it is
 * claimed because it is structural rather than statistical. A restaurant does
 * not have a checkout to debug; a law firm does not have a purchase value to
 * pass; a dealership does not sell a car in the session that produced the
 * click. None of that requires a benchmark, a threshold or a performance
 * claim, and none appears here. Anything that would — "restaurants convert at
 * X%", "legal CPAs run high" — is a number we cannot source and therefore do
 * not write.
 *
 * `mixed` and `unknown` are first-class answers, not fallbacks to hide a gap.
 * `mixed` says the label genuinely covers two business models; `unknown` says
 * we were not told, or were told something we do not recognise.
 */
export const BUSINESS_MODELS = ['transactional', 'lead_generation', 'local_footfall', 'mixed', 'unknown'] as const;
export type BusinessModel = (typeof BUSINESS_MODELS)[number];

type ByBusinessModel<T> = Readonly<Record<BusinessModel, T>>;

/**
 * Keyed by `src/config/industries.ts` ids, including subcategory ids.
 *
 * This mapping would be better living in the registry beside the taxonomy it
 * describes — a new industry added there should not be able to reach this file
 * unclassified. It is here only because this engine cannot edit `src/config`.
 * `assertEveryIndustryIsClassified` in the test suite fails the build if the
 * taxonomy gains an entry this map has not been told about.
 */
export const INDUSTRY_BUSINESS_MODEL: Readonly<Record<string, BusinessModel>> = {
  // Sells online; the click and the money can be in the same session.
  'apparel-fashion-jewelry': 'transactional',
  ecommerce: 'transactional',
  furniture: 'transactional',
  'arts-entertainment': 'transactional',
  travel: 'transactional',

  // Records an enquiry. The sale happens later, off the platform.
  'automotive-for-sale': 'lead_generation',
  'b2b-services': 'lead_generation',
  'career-employment': 'lead_generation',
  dental: 'lead_generation',
  education: 'lead_generation',
  'finance-insurance': 'lead_generation',
  healthcare: 'lead_generation',
  'home-services': 'lead_generation',
  'industrial-commercial': 'lead_generation',
  'legal-services': 'lead_generation',
  'real-estate': 'lead_generation',

  // Completes by phone, by booking, or by someone walking in.
  'automotive-repair-service-parts': 'local_footfall',
  'beauty-personal-care': 'local_footfall',
  'health-fitness': 'local_footfall',
  'personal-services': 'local_footfall',
  'restaurants-food': 'local_footfall',
  'sports-recreation': 'local_footfall',

  // One label, two business models. Saying which would be a guess.
  'animals-pets': 'mixed',   // a veterinary practice books; a pet supplies shop sells.
  automotive: 'mixed',       // resolved once a subcategory is chosen, not before.

  // Explicitly cross-industry. Selected on purpose, and tells us nothing.
  other: 'unknown',
};

/**
 * The business model for a selection, or `unknown`.
 *
 * The subcategory wins when present: "Automotive" alone cannot be classified,
 * and the taxonomy splits it for exactly that reason.
 */
export function businessModelFor(industry?: string | null, subcategory?: string | null): BusinessModel {
  const resolved = resolveIndustryId(subcategory) ?? resolveIndustryId(industry);
  if (!resolved) return 'unknown';
  return INDUSTRY_BUSINESS_MODEL[resolved] ?? 'unknown';
}

/** Every taxonomy id this file must classify. Used by the coverage test. */
export function classifiableIndustryIds(): string[] {
  const ids: string[] = [];
  for (const industry of INDUSTRY_DEFINITIONS) {
    ids.push(industry.id);
    for (const subcategory of industry.subcategories) ids.push(subcategory.id);
  }
  return ids;
}

/* ---------------------------------------------------------------- *
 * Shared copy fragments
 * ---------------------------------------------------------------- */

const NO_ROW_DETAIL =
  'Campaign-level rows carry no detail beneath the campaign name, so the file cannot show where inside a campaign the pattern comes from.';

const INTERNAL_COMPARISON =
  "The comparison is to this account's own average, which locates where to look. It is not a judgement against the wider market.";

/**
 * What a counted outcome most likely IS for this kind of business — attached
 * to the recommendations where mistaking a lead for a sale changes the
 * decision. Hedged on purpose: the industry makes one reading likely, it does
 * not make it certain, and this file has no way to check.
 */
const CONVERSION_MEANING: ByBusinessModel<string> = {
  transactional:
    'Businesses in this industry usually sell online, so what is counted here is most likely a sale. The file cannot see returns, cancellations or margin, so a recorded sale is not the same as money kept.',
  lead_generation:
    'Businesses in this industry usually record an enquiry rather than a sale, so what is counted here is most likely a lead. The file cannot show how many of those leads became customers, which is why a campaign with cheaper leads is not automatically the better campaign.',
  local_footfall:
    'Businesses in this industry usually complete the sale by phone, by booking or in person. Those outcomes reach an ads export only if they were deliberately sent to the platform, so the counts here may be lower than what these campaigns actually produced.',
  mixed:
    'The industry selected covers both businesses that sell online and businesses that take an enquiry or a booking first. Nothing here assumes which of the two these campaigns are meant to produce.',
  unknown:
    'This report does not know how this business turns a click into an outcome — whether it sells online, takes an enquiry first, or completes the sale by phone or in person. A sale, a lead and a phone call are all counted the same way by the file.',
};

/** Used for both `mixed` and `unknown`: the honest superset of the others. */
const POST_CLICK_BLIND_SPOT_ALL =
  'What happens after the click is invisible to an ads export. A slow page, a form that fails to submit, a broken checkout and a phone call nobody recorded all leave the same gap in this file.';

const POST_CLICK_BLIND_SPOT: ByBusinessModel<string> = {
  transactional:
    'Landing page behaviour, drop-off on the way to the basket and checkout failures are invisible to an ads export, so a working campaign and a broken checkout look the same here.',
  lead_generation:
    'Landing page behaviour, form validation errors and a form that fails to submit are invisible to an ads export, so a working campaign and a broken form look the same here.',
  local_footfall:
    'What happens after the click is invisible to an ads export: a slow page, a call that went unanswered and a visit that was never recorded all leave the same gap in this file.',
  mixed: POST_CLICK_BLIND_SPOT_ALL,
  unknown: POST_CLICK_BLIND_SPOT_ALL,
};

/* ---------------------------------------------------------------- *
 * Library shape
 * ---------------------------------------------------------------- */

/**
 * Platform-specific actions. Separate arrays per platform is the mechanism
 * that stops Google advice leaking into a Meta report: there is no shared
 * pool of actions to draw the wrong one from.
 */
export type PlatformVariant = {
  suggestedActions: string[];
  /** Appended to the base limitations. */
  extraLimitations?: string[];
  /**
   * The platform-specific half of `requiredNextData`, and required rather than
   * optional so a missing dialect is a type error. This is the half that goes
   * wrong silently: a search terms export and a placement breakdown answer the
   * same question, and naming the wrong one sends the reader looking for a
   * report their platform does not produce.
   */
  extraRequiredNextData: string[];
  /**
   * Appended when the industry identifies a business model. Written per model
   * because the same instruction is wrong for a restaurant and for a shop.
   */
  actionsByBusinessModel?: ByBusinessModel<string[]>;
};

/**
 * `fixed` pins the priority regardless of severity (tracking gaps outrank the
 * severity they were filed under, because nothing else can be judged without
 * them). `floor` raises a low severity but never lowers a high one.
 */
export type PriorityRule = {
  fixed?: Priority;
  floor?: Priority;
};

export type RecommendationDefinition = {
  /** The REC_ code emitted for this finding. */
  code: string;
  /**
   * What KIND of number the rule behind this recommendation fired on — a fact
   * about the rule, not a verdict on it. `confidenceFor` turns it into a
   * confidence level; nothing here states a confidence directly, because a
   * hand-assigned level is exactly the fabrication this engine exists to
   * prevent. A finding that declares its own `thresholdKind` overrides this.
   */
  thresholdKind: ThresholdKind;
  title: PlatformText;
  problem: PlatformText;
  /** Qualitative only. */
  expectedOutcome: PlatformText;
  limitations: PlatformText[];
  limitationsByBusinessModel?: ByBusinessModel<string[]>;
  /**
   * The platform-neutral half of `requiredNextData`: what the reader would have
   * to supply before this advice could be firmer. Written as `PlatformText` so
   * an item that needs a dialect gets one rather than being left shared and
   * wrong.
   */
  requiredNextData: PlatformText[];
  /**
   * True where what counts as a conversion changes the reader's decision. Those
   * recommendations carry the business-model caveat; the ones about export
   * hygiene do not, because a duplicated row is a duplicated row whatever the
   * business sells.
   */
  conversionSensitive?: boolean;
  priority?: PriorityRule;
  platforms: Record<Platform, PlatformVariant>;
};

/* ---------------------------------------------------------------- *
 * The library — keyed by finding code
 * ---------------------------------------------------------------- */

export const RECOMMENDATION_LIBRARY: Record<string, RecommendationDefinition> = {
  MISSING_CONVERSION_TRACKING: {
    code: 'REC_ESTABLISH_CONVERSION_TRACKING',
    thresholdKind: 'mathematical',
    title: 'Establish conversion tracking before judging anything else',
    problem: {
      google_ads:
        'The export carries no usable conversion data. Without it, cost per conversion, conversion rate and return on ad spend cannot be calculated at all, and every remaining metric describes traffic rather than results.',
      meta_ads:
        'The export carries no usable result data. Without it, cost per result, the share of link clicks that produce a result, and return on ad spend cannot be calculated at all, and every remaining metric describes traffic rather than outcomes.',
    },
    expectedOutcome: {
      google_ads:
        'Tracking is the precondition for the rest of this audit, not an improvement to it. Until conversions are recorded there is no way to separate profitable spend from wasted spend, however healthy the traffic numbers look.',
      meta_ads:
        'Tracking is the precondition for the rest of this audit, not an improvement to it. Until results are recorded there is no way to separate profitable spend from wasted spend, however healthy the traffic numbers look.',
    },
    // A data gap by severity, but a high-priority recommendation: nothing else
    // in the account can be judged while it stands.
    priority: { fixed: 'high' },
    conversionSensitive: true,
    limitations: [
      'A CSV cannot confirm whether tracking is installed or firing. The absence of the column is the only thing visible here.',
      'Any grade produced from this file covers traffic only and must not be read as account performance.',
    ],
    requiredNextData: [
      'A statement of which single action counts as a real outcome for this business, so the report can name what is being counted instead of assuming it.',
      {
        google_ads:
          'A re-export that includes the conversions column, taken after tracking has recorded a full reporting period.',
        meta_ads:
          'A re-export that includes the results column, taken after events have recorded a full reporting period.',
      },
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Confirm a conversion action is configured and marked as a primary action for reporting.',
          'Verify the tag fires on the pages that represent a real outcome, and that it is not counting the same outcome twice.',
          'Re-export the report with the conversions column included once tracking has recorded data.',
          'Until then, read every cost and click figure in this report as traffic data only.',
        ],
        actionsByBusinessModel: {
          transactional: [
            'Decide which step is the outcome worth counting — the completed order rather than the item added to a basket — and make that the primary action.',
          ],
          lead_generation: [
            'Decide which enquiry counts as the outcome: a submitted form, an answered call, a booked appointment. Counting all of them as one undifferentiated action makes the campaign that produces the weakest enquiries look like the cheapest.',
          ],
          local_footfall: [
            'Decide how an outcome that happens by phone, by booking or in person is going to reach the platform at all. Call tracking, a booking system or an imported offline action are the usual routes, and without one of them this account can only ever report the click.',
          ],
          mixed: [
            'Settle what a single outcome is for this business before configuring anything, since this industry covers both selling online and taking an enquiry first.',
          ],
          unknown: [
            'Name the one action that represents a real outcome for this business before configuring anything, so the figures that follow describe results rather than traffic.',
          ],
        },
        extraRequiredNextData: [
          'The list of conversion actions configured in the account, and which of them are marked as primary for reporting.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Confirm the pixel or Conversions API is installed and that the events you care about are being received.',
          'Check that each campaign optimises for the event you actually want, since the Results column reports whatever the chosen objective defines.',
          'Re-export the report with the results column included once events are recording.',
          'Until then, read every cost and click figure in this report as traffic data only.',
        ],
        actionsByBusinessModel: {
          transactional: [
            'Decide which event is the outcome worth counting — the completed purchase rather than the item added to a basket — and optimise each campaign for that event.',
          ],
          lead_generation: [
            'Decide which enquiry event counts as the outcome: a submitted lead form, an answered call, a booked appointment. Optimising for all of them at once makes the campaign that produces the weakest enquiries look like the cheapest.',
          ],
          local_footfall: [
            'Decide how an outcome that happens by phone, by booking or in person is going to reach the platform at all. Offline event uploads, call reporting or a booking system are the usual routes, and without one of them this account can only ever report the click.',
          ],
          mixed: [
            'Settle what a single outcome is for this business before optimising anything, since this industry covers both selling online and taking an enquiry first.',
          ],
          unknown: [
            'Name the one event that represents a real outcome for this business before optimising anything, so the figures that follow describe results rather than traffic.',
          ],
        },
        extraRequiredNextData: [
          'The list of events the pixel or Conversions API is receiving, and which event each campaign optimises for.',
        ],
      },
    },
  },

  SPEND_NO_CONVERSIONS: {
    code: 'REC_REVIEW_NON_CONVERTING_SPEND',
    thresholdKind: 'statistical',
    title: {
      google_ads: 'Review campaigns that spent without recording a conversion',
      meta_ads: 'Review campaigns that spent without recording a result',
    },
    problem: {
      google_ads:
        'One or more campaigns spent budget over the reporting period while the file records no conversions against them. The file shows that this happened. It cannot show whether the traffic was wrong, the destination failed, or the conversion was simply never tracked.',
      meta_ads:
        'One or more campaigns spent budget over the reporting period while the file records no results against them. The file shows that this happened. It cannot show whether the audience was wrong, the destination failed, or the event was simply never tracked.',
    },
    expectedOutcome:
      'Deciding, campaign by campaign, whether the spend is untracked or genuinely unproductive is what makes the rest of the account judgeable. Whether that releases any budget depends on which of the two it turns out to be, and campaign-level data cannot say in advance.',
    priority: { floor: 'medium' },
    conversionSensitive: true,
    limitations: [
      {
        google_ads:
          'The CSV records conversions as the platform counted them. It cannot show whether tracking was installed, firing, or attributing correctly.',
        meta_ads:
          'The CSV records results as the platform counted them. It cannot show whether the pixel or Conversions API was installed, firing, or attributing correctly.',
      },
      {
        google_ads: 'Conversions that landed after the end of the reporting period are not in this file.',
        meta_ads: 'Results that landed after the end of the reporting period are not in this file.',
      },
      NO_ROW_DETAIL,
    ],
    requiredNextData: [
      {
        google_ads:
          'A re-export covering a period at least as long as the conversion window in use, so conversions that landed after the file was taken are included.',
        meta_ads:
          'A re-export covering a period at least as long as the attribution window in use, so results that landed after the file was taken are included.',
      },
      'The destination each affected campaign sends to, since a page that no longer loads and traffic that never converted leave the same trace in an export.',
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Confirm conversion tracking is live and attributed to these campaigns before treating the spend as wasted. A tag that never fired looks identical to traffic that never converted.',
          'Open the search terms report for each campaign and check how much of the spend went to queries unrelated to what you sell.',
          'Add negative keywords for query patterns that are clearly outside what you sell.',
          'Check the landing page each campaign sends to, and whether it still loads and still matches the promise in the ad.',
          'Compare the conversion window and attribution model against the period this file covers.',
        ],
        extraLimitations: [
          'Search terms, Quality Score, ad strength and impression share are not present in this export.',
        ],
        extraRequiredNextData: [
          'A search terms report for the affected campaigns, which shows what the spend was actually matched against.',
          'Confirmation that a conversion action is live and attributed to these campaigns, which no export can show.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Confirm the pixel or Conversions API is firing for these campaigns and that the event you optimise for is the one shown in the Results column.',
          // The old wording here finished "a traffic campaign will never report
          // a purchase", which told a law firm and a restaurant that their
          // outcome was a purchase. The platform fact is the same without it.
          'Check which objective each campaign runs on. Results counts whatever that objective defines, so a campaign optimised for traffic will not report the outcome you are judging it on.',
          'Review the attribution setting against the period this file covers. Results attributed outside that window are not in it.',
          'Check the destination each campaign sends to, and whether it still loads and still matches the creative.',
        ],
        extraLimitations: [
          'Placement, audience and creative breakdowns are not present in this export.',
        ],
        extraRequiredNextData: [
          'A placement and audience breakdown for the affected campaigns, which a campaign-level export averages away.',
          'Confirmation that the pixel or Conversions API is firing for these campaigns, which no export can show.',
        ],
      },
    },
  },

  SPEND_CONCENTRATION: {
    code: 'REC_REVIEW_SPEND_CONCENTRATION',
    thresholdKind: 'internal_heuristic',
    title: 'Check whether concentrated spend is earning its share',
    problem:
      'A large share of total spend sits in a small number of campaigns. Concentration is not automatically wrong, and is often deliberate, but it means the whole account result depends on those campaigns continuing to perform.',
    expectedOutcome:
      'Confirming the concentration is deliberate turns a single point of exposure into a decision you have made on purpose. Any budget shift that follows is a judgement call, and this file cannot tell you what reallocated spend would earn somewhere else.',
    limitations: [
      'Share of spend says nothing about whether the concentration was intentional.',
      'The file does not show budget caps, bid strategy or delivery limits, so a small campaign may be constrained rather than unwanted.',
    ],
    requiredNextData: [
      'The budget set on each campaign, so a small campaign that is capped can be told apart from one that is genuinely unwanted.',
      'A statement of whether this distribution was intended for the period, which is the only thing that settles whether concentration is a risk or a decision.',
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Compare the cost per conversion of the concentrated campaigns against the rest of the account, using the figures in your own export.',
          'Check whether the smaller campaigns are limited by budget rather than by demand before concluding they deserve less.',
          'Check the bid strategy on the concentrated campaigns, since an automated strategy will keep buying whatever the target allows.',
          'Decide deliberately whether this distribution is what you intended for the period.',
        ],
        extraRequiredNextData: [
          'The bid strategy and any target cost per conversion or target return set on the concentrated campaigns.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Compare the cost per result of the concentrated campaigns against the rest of the account, using the figures in your own export.',
          'Check whether the smaller campaigns have enough budget to leave the learning phase before concluding they deserve less.',
          'Check whether the concentrated campaigns overlap in audience with the smaller ones, which can starve the smaller ones of delivery.',
          'Decide deliberately whether this distribution is what you intended for the period.',
        ],
        extraRequiredNextData: [
          'The bid strategy and any cost per result goal set on the concentrated campaigns.',
        ],
      },
    },
  },

  LOW_CTR_VS_ACCOUNT: {
    code: 'REC_INVESTIGATE_LOW_CTR',
    thresholdKind: 'internal_heuristic',
    title: {
      google_ads: "Investigate click-through rate well below this account's own average",
      meta_ads: "Investigate link click-through rate well below this account's own average",
    },
    problem: {
      google_ads:
        'Some campaigns draw far fewer clicks per impression than the rest of this account. Several unrelated causes produce the same number, and campaign-level rows cannot separate them.',
      meta_ads:
        'Some campaigns draw far fewer link clicks per impression than the rest of this account. Several unrelated causes produce the same number, and campaign-level rows cannot separate them.',
    },
    expectedOutcome: {
      google_ads:
        'Narrowing the cause to ad relevance, keyword-to-ad match or search intent is the step that makes a fix possible at all. Whether tightening those lifts clicks depends on which one is responsible, and this export cannot tell you which.',
      meta_ads:
        'Narrowing the cause to creative fatigue, audience fit or placement mix is the step that makes a fix possible at all. Whether refreshing those lifts link clicks depends on which one is responsible, and this export cannot tell you which.',
    },
    limitations: [INTERNAL_COMPARISON, NO_ROW_DETAIL],
    requiredNextData: [
      'A longer reporting period, so a short run of unusual delivery is not read as a pattern.',
      'The campaign type of each affected campaign, since campaign types that reach people in different ways are not comparable on this measure.',
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Review ad relevance and keyword-to-ad match for the affected campaigns.',
          'Open the search terms report and check whether the queries triggering these ads carry the intent the ads were written for.',
          'Review match types, and add negative keywords for queries that are clearly off-target.',
          'Check ad strength and whether enough assets are present for the ad format in use.',
          'Read Quality Score in the interface. It bears on this and is not present in the export.',
        ],
        extraLimitations: [
          'Search terms, Quality Score, ad strength and impression share are not present in this export.',
        ],
        extraRequiredNextData: [
          'A search terms report for the affected campaigns, so the queries behind the impressions can be read.',
          'Quality Score and ad strength as shown in the interface, neither of which appears in a campaign-level export.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Check creative fatigue: how long each ad has been running, and whether frequency has climbed over that time.',
          'Review audience overlap between the affected campaigns and the rest of the account.',
          'Break delivery down by placement. Link CTR varies widely between feeds, stories and reels, and the campaign row averages them together.',
          'Compare the creative in the affected campaigns against what is working elsewhere in the account.',
        ],
        extraLimitations: [
          'Placement, creative and audience breakdowns are not present in this export.',
          'Link CTR counts outbound clicks and is not the same measurement as a Google Ads click-through rate, so the two must not be compared.',
        ],
        extraRequiredNextData: [
          'A placement breakdown for the affected campaigns, since feeds, stories and reels do not draw clicks at the same rate.',
          'Frequency and the date each creative started running, which together show whether fatigue is in play.',
        ],
      },
    },
  },

  HIGH_CPA_VS_ACCOUNT: {
    code: 'REC_INVESTIGATE_HIGH_CPA',
    thresholdKind: 'internal_heuristic',
    title: {
      google_ads: "Investigate cost per conversion well above this account's own average",
      meta_ads: "Investigate cost per result well above this account's own average",
    },
    problem: {
      google_ads:
        'Some campaigns pay substantially more for each recorded conversion than the rest of this account. A higher cost can be correct for a campaign that brings better customers, and the file does not carry what is needed to tell.',
      meta_ads:
        'Some campaigns pay substantially more for each recorded result than the rest of this account. A higher cost can be correct for a campaign that brings better customers, and the file does not carry what is needed to tell.',
    },
    expectedOutcome:
      'Separating campaigns that are genuinely expensive from those that count something different or sell something more valuable is what turns this into a budget decision. Where it lands depends on figures this export does not contain.',
    conversionSensitive: true,
    limitations: [
      {
        google_ads:
          'The file does not show what each conversion was worth unless a conversion value column was included.',
        meta_ads: 'The file does not show what each result was worth unless a conversion value column was included.',
      },
      {
        google_ads:
          'Campaigns may be counting different conversions. The CSV shows one number per campaign with no definition attached to it.',
        meta_ads:
          'Campaigns may be counting different results. The CSV shows one number per campaign with no definition attached to it.',
      },
      NO_ROW_DETAIL,
    ],
    requiredNextData: [
      {
        google_ads:
          'The value of each conversion, or closed-sale figures from your own records, since a higher cost per conversion can be correct for a campaign that brings better customers.',
        meta_ads:
          'The value of each result, or closed-sale figures from your own records, since a higher cost per result can be correct for a campaign that brings better customers.',
      },
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Check what the affected campaigns are bidding on, and whether the search terms behind the conversions carry the intent you want to pay for.',
          'Compare the conversion actions counted in each campaign. Campaigns counting different actions are not comparable on cost per conversion.',
          'Check bid strategy and target settings on the affected campaigns before moving any budget.',
          'Compare the revenue or lead quality behind these conversions. Value is the missing half of this comparison.',
        ],
        extraRequiredNextData: [
          'Which conversion action each affected campaign counts, so campaigns counting different things are not compared on the same figure.',
          'The search terms behind the recorded conversions in the affected campaigns.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Compare the optimisation event of each campaign. Results counts whatever the objective defines, so campaigns on different objectives are not comparable on cost per result.',
          'Check audience size and overlap on the affected campaigns, including whether they are competing with each other for the same people.',
          'Review the attribution setting in Ads Manager. Cost per result moves with the attribution window chosen.',
          'Compare the revenue or lead quality behind these results. Value is the missing half of this comparison.',
        ],
        extraRequiredNextData: [
          'Which event each affected campaign optimises for, so campaigns on different objectives are not compared on the same figure.',
          'The attribution setting each affected campaign reported under, which moves this figure on its own.',
        ],
      },
    },
  },

  HIGH_CPC_VS_ACCOUNT: {
    code: 'REC_INVESTIGATE_HIGH_CPC',
    thresholdKind: 'internal_heuristic',
    title: {
      google_ads: "Investigate cost per click well above this account's own average",
      meta_ads: "Investigate cost per link click well above this account's own average",
    },
    problem: {
      google_ads:
        'Some campaigns pay substantially more for each click than the rest of this account. Click prices are set by auction competition as much as by anything in your control, so a higher figure is not by itself a fault.',
      meta_ads:
        'Some campaigns pay substantially more for each link click than the rest of this account. Click prices are set by auction competition as much as by anything in your control, so a higher figure is not by itself a fault.',
    },
    expectedOutcome:
      'Separating competitive pressure from the settings you control is what makes this actionable. Whether the price per click moves at all depends on an auction no export can see or predict.',
    limitations: [
      'Auction prices depend on competitors, who appear in no export.',
      'The file does not show bid strategy, budget caps or targeting settings.',
      INTERNAL_COMPARISON,
    ],
    requiredNextData: [
      'The bid strategy, budget cap and targeting settings on the affected campaigns, none of which appear in an export.',
      'A longer reporting period, since auction prices move from week to week for reasons outside the account.',
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Check the bid strategy and any cost or return targets set on the affected campaigns.',
          'Review match types and the search terms the clicks came from. Broader matching usually reaches more expensive auctions.',
          'Check whether campaigns in this account are competing with each other for the same keywords.',
          'Read Quality Score in the interface. It bears on what you pay per click and is not present in the export.',
        ],
        extraRequiredNextData: [
          'Match types and a search terms report, which show how broadly the affected campaigns are reaching.',
          'Quality Score from the interface, which bears on what each click costs and is not in the file.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Check how narrow the targeting is. A small audience is usually more expensive to reach.',
          'Review audience overlap with other active campaigns, which raises cost when campaigns bid against each other for the same people.',
          'Break cost per click down by placement before changing bids. Automatic placements average cheap and expensive inventory together.',
          'Check whether creative fatigue is pushing delivery toward more expensive inventory as the cheaper impressions are used up.',
        ],
        extraRequiredNextData: [
          'Audience size and overlap for the affected campaigns, which a campaign row cannot show.',
          'A placement breakdown, since automatic placements average cheap and expensive inventory together.',
        ],
      },
    },
  },

  LOW_CONVERSION_RATE_VS_ACCOUNT: {
    code: 'REC_INVESTIGATE_LOW_CONVERSION_RATE',
    thresholdKind: 'internal_heuristic',
    title: {
      google_ads: "Investigate conversion rate well below this account's own average",
      // Meta has a 'result rate' column and it is results over IMPRESSIONS,
      // not over link clicks. Naming it here would point the reader at a
      // different number from the one this finding is about.
      meta_ads: 'Investigate campaigns turning far fewer link clicks into results than the rest of this account',
    },
    problem: {
      google_ads:
        'Some campaigns convert a far smaller share of their clicks than the rest of this account. The gap can sit in the traffic, in the destination, or in how conversions are counted for those campaigns, and campaign-level rows cannot distinguish between them.',
      meta_ads:
        'Some campaigns turn a far smaller share of their link clicks into results than the rest of this account. The gap can sit in the audience, in the destination, or in which event each campaign counts as a result, and campaign-level rows cannot distinguish between them.',
    },
    expectedOutcome: {
      google_ads:
        'Working out which of traffic, destination or counting is responsible is what makes the gap fixable. The size of any improvement depends on which it turns out to be, and this file cannot establish that.',
      meta_ads:
        'Working out which of audience, destination or counting is responsible is what makes the gap fixable. The size of any improvement depends on which it turns out to be, and this file cannot establish that.',
    },
    conversionSensitive: true,
    limitations: [INTERNAL_COMPARISON, NO_ROW_DETAIL],
    // Replaces a fixed sentence that named 'checkout failures' to every
    // reader, including the restaurants and clinics that have no checkout.
    limitationsByBusinessModel: {
      transactional: [POST_CLICK_BLIND_SPOT.transactional],
      lead_generation: [POST_CLICK_BLIND_SPOT.lead_generation],
      local_footfall: [POST_CLICK_BLIND_SPOT.local_footfall],
      mixed: [POST_CLICK_BLIND_SPOT.mixed],
      unknown: [POST_CLICK_BLIND_SPOT.unknown],
    },
    requiredNextData: [
      'Landing page analytics for the affected campaigns — load time, and where visitors leave — which no ads export contains.',
      'A longer reporting period, so a short run is not read as a pattern.',
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Check the landing page each affected campaign sends to, including how fast it loads and whether the offer still matches the ad.',
          'Open the search terms report and check whether the clicks are coming from research intent rather than buying intent.',
          'Add negative keywords for query patterns that are clearly outside what you sell.',
          'Confirm the same conversion actions are counted for these campaigns as for the rest of the account.',
        ],
        extraRequiredNextData: [
          'A search terms report, so research intent can be told apart from buying intent.',
          'Which conversion actions are counted for the affected campaigns, compared with the rest of the account.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Check the destination each affected campaign sends to, including how fast it loads and whether the offer still matches the creative.',
          'Compare the optimisation event of these campaigns with the rest of the account. A campaign optimised for traffic will not produce the same share of outcomes as one optimised for the outcome itself.',
          'Review audience definition and overlap on the affected campaigns.',
          'Confirm the same event is being counted as a result across the campaigns being compared.',
        ],
        extraLimitations: [
          'This figure is results divided by link clicks, calculated here from your file. The result rate shown in Ads Manager divides results by impressions instead, so the two will not match.',
        ],
        extraRequiredNextData: [
          'The optimisation event of each affected campaign, compared with the rest of the account.',
          'An audience breakdown for the affected campaigns, which a campaign row averages away.',
        ],
      },
    },
  },

  IMPRESSIONS_NO_CLICKS: {
    code: 'REC_REVIEW_IMPRESSIONS_WITHOUT_CLICKS',
    thresholdKind: 'statistical',
    title: {
      google_ads: 'Review campaigns serving impressions but earning no clicks',
      meta_ads: 'Review campaigns serving impressions but earning no link clicks',
    },
    problem: {
      google_ads:
        'One or more campaigns accumulated impressions over the period without a single click. With no clicks there is no engagement signal to judge, only delivery.',
      meta_ads:
        'One or more campaigns accumulated impressions over the period without a single link click. With no link clicks there is no engagement signal to judge, only delivery.',
    },
    expectedOutcome:
      'Establishing whether these campaigns are reaching the wrong people or simply being ignored tells you whether to fix them or stop them. Neither direction can be chosen from delivery counts alone.',
    limitations: [
      {
        google_ads: 'With zero clicks there is no engagement data to analyse, only delivery counts.',
        meta_ads: 'With zero link clicks there is no engagement data to analyse, only delivery counts.',
      },
      'The file does not show whether the ads were approved, paused mid-period, or limited in delivery.',
    ],
    requiredNextData: [
      'Confirmation that the ads were approved and serving for the whole period, which the export does not record.',
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Check which network the impressions came from. Display and video inventory behaves very differently from search.',
          'Review the ads themselves in the interface: whether they are approved, serving, and written for the queries being matched.',
          'Open the search terms report to see what these impressions were matched against.',
          'Check whether the impression volume is large enough to conclude anything from, or merely a handful.',
        ],
        extraRequiredNextData: [
          'The network each affected campaign served on, since display and video inventory behaves nothing like search.',
          'A search terms report showing what these impressions were matched against.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Check which placements the impressions came from. A campaign delivering mostly into one placement behaves differently from the account average.',
          'Review the creative in Ads Manager: whether it is approved, running, and whether a link click is the action it actually asks for.',
          'Check frequency. Impressions shown repeatedly to the same small audience are not the same as reach.',
          'Check whether the impression volume is large enough to conclude anything from, or merely a handful.',
        ],
        extraRequiredNextData: [
          'A placement breakdown showing where these impressions were actually delivered.',
          'Frequency for the affected campaigns, which separates reach from the same people seeing the same ad again.',
        ],
      },
    },
  },

  ZERO_IMPRESSIONS: {
    code: 'REC_REVIEW_NON_SERVING_CAMPAIGNS',
    thresholdKind: 'mathematical',
    title: 'Review campaigns that recorded no impressions',
    problem:
      'One or more campaigns show no impressions for the period. A campaign that never served is neither good nor bad. It is simply absent from every performance comparison in this report.',
    expectedOutcome:
      'Knowing whether these campaigns are paused on purpose or blocked from serving keeps them out of comparisons they would otherwise distort. Nothing about their performance can be judged until they deliver.',
    limitations: [
      'The export records zero impressions but not the reason for them.',
      'Campaign status, schedule and approval state are not columns in this file.',
    ],
    requiredNextData: [
      'Campaign status, schedule, and start and end dates covering the period this file describes.',
      'Any disapproval, billing interruption or budget left at zero recorded against these campaigns.',
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Check campaign status, start and end dates, and whether the campaign was active during the period this file covers.',
          'Check for disapprovals, billing interruptions, or a budget left at zero.',
          'Check whether bids or targeting are too restrictive for the campaign to enter any auction.',
          'Keep these campaigns out of account averages. A campaign that never served distorts every rate it is included in.',
        ],
        extraRequiredNextData: [
          'The bids and targeting on the affected campaigns, which decide whether they could enter an auction at all.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Check campaign status and schedule, and whether the campaign was active during the period this file covers.',
          'Check for rejected ads, billing interruptions, or a budget left at zero.',
          'Check whether the audience is too narrow or the bid cap too low for the campaign to deliver at all.',
          'Keep these campaigns out of account averages. A campaign that never delivered distorts every rate it is included in.',
        ],
        extraRequiredNextData: [
          'Audience size and any bid cap on the affected campaigns, which decide whether they could deliver at all.',
        ],
      },
    },
  },

  CLICKS_NO_IMPRESSIONS: {
    code: 'REC_VERIFY_CLICKS_WITHOUT_IMPRESSIONS',
    thresholdKind: 'hard_constraint',
    title: {
      google_ads: 'Verify rows reporting clicks with no impressions',
      meta_ads: 'Verify rows reporting link clicks with no impressions',
    },
    problem: {
      google_ads:
        'One or more rows record clicks against zero impressions. That combination cannot occur in normal delivery, so the row is more likely an export, date-range or reporting artefact than a real event.',
      meta_ads:
        'One or more rows record link clicks against zero impressions. That combination cannot occur in normal delivery, so the row is more likely an export, date-range or reporting artefact than a real event.',
    },
    expectedOutcome: {
      google_ads:
        'Confirming whether these rows are an artefact or genuine protects every rate calculated from them. Until they are explained, the click-through rate of the affected campaigns should be treated as unreliable.',
      meta_ads:
        'Confirming whether these rows are an artefact or genuine protects every rate calculated from them. Until they are explained, the link click-through rate of the affected campaigns should be treated as unreliable.',
    },
    priority: { floor: 'medium' },
    limitations: [
      'The CSV cannot show how the export was generated or which filters were applied to it.',
      'Rates calculated from a contradictory row are unreliable regardless of how they are formatted.',
    ],
    requiredNextData: [
      {
        google_ads:
          'A re-export over the same date range with no segments applied, so the affected rows can be compared against a clean file.',
        meta_ads:
          'A re-export over the same date range with no breakdowns applied, so the affected rows can be compared against a clean file.',
      },
      'The account totals as the interface reports them for the same period, so this file can be reconciled against them.',
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Re-export the report over the same date range with no segments applied, then compare the affected rows.',
          'Check whether the export mixes date ranges, or includes rows filtered differently from the rest.',
          'Treat the click-through rate of these campaigns as unusable until the rows reconcile with the interface.',
        ],
        extraRequiredNextData: [
          'Confirmation of which filters and date range the original export was generated with.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Re-export over the same date range with no breakdowns applied, then compare the affected rows.',
          'Check whether the export mixes attribution settings or date ranges across its rows.',
          'Treat the link click-through rate of these campaigns as unusable until the rows reconcile with Ads Manager.',
        ],
        extraRequiredNextData: [
          'Confirmation of which attribution setting and date range the original export was generated with.',
        ],
      },
    },
  },

  MISSING_CONVERSION_VALUE: {
    code: 'REC_ADD_CONVERSION_VALUES',
    thresholdKind: 'mathematical',
    title: 'Record conversion value so returns can be judged, not just counts',
    problem: {
      google_ads:
        'Conversions are being counted but not valued. Without a value every conversion in the account weighs the same, and return on ad spend cannot be calculated at all.',
      meta_ads:
        'Results are being counted but not valued. Without a value every result in the account weighs the same, and return on ad spend cannot be calculated at all.',
    },
    expectedOutcome: {
      google_ads:
        'Attaching value is what lets you tell a cheap conversion from a profitable one. Which campaigns change position once value is attached cannot be known until the values exist.',
      meta_ads:
        'Attaching value is what lets you tell a cheap result from a profitable one. Which campaigns change position once value is attached cannot be known until the values exist.',
    },
    conversionSensitive: true,
    limitations: [
      {
        google_ads:
          'Without values, cost per conversion is the only efficiency measure available, and it treats every conversion as equal.',
        meta_ads:
          'Without values, cost per result is the only efficiency measure available, and it treats every result as equal.',
      },
      {
        google_ads: 'The file cannot show whether conversions of very different worth are being counted together.',
        meta_ads: 'The file cannot show whether results of very different worth are being counted together.',
      },
    ],
    requiredNextData: [
      'A value for each outcome the account records, taken from your own sales or closed-deal figures. Nothing in an ads export can supply it.',
      'A re-export including the conversion value column, once values are recording.',
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Assign a value to each conversion action, even an estimated one.',
          'Re-export with the conversion value column once values are recording, so return on ad spend can be compared.',
        ],
        actionsByBusinessModel: {
          transactional: [
            'Confirm the transaction value is passed with the conversion rather than a fixed placeholder, so a large order and a small one are not recorded as the same event.',
          ],
          lead_generation: [
            'Set an estimated value per enquiry type from your own closed-sale records. This file cannot tell you what an enquiry is worth; only your sales data can.',
          ],
          local_footfall: [
            'Work out what a booking or a visit is worth on average before valuing anything, and check first that those outcomes reach the platform at all. An outcome the platform never received cannot carry a value.',
          ],
          mixed: [
            'Settle whether what is being counted is a sale or an enquiry before assigning a value, since this industry contains both and they are not worth the same.',
          ],
          unknown: [
            'Settle what is being counted before assigning a value to it. A sale and an enquiry are not worth the same, and this file does not say which one the account records.',
          ],
        },
        extraRequiredNextData: [
          'Confirmation of whether the value is passed with each conversion or set as a fixed figure on the conversion action.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Pass a value with the conversion event, even an estimated one.',
          'Re-export with the conversion value column once values are recording, so return on ad spend can be compared.',
        ],
        actionsByBusinessModel: {
          transactional: [
            'Confirm the purchase value is sent with the event rather than a fixed placeholder, so a large order and a small one are not recorded as the same event.',
          ],
          lead_generation: [
            'Set an estimated value on the enquiry event from your own closed-sale records. This file cannot tell you what an enquiry is worth; only your sales data can.',
          ],
          local_footfall: [
            'Work out what a booking or a visit is worth on average before valuing anything, and check first that those outcomes reach the platform at all. An outcome the platform never received cannot carry a value.',
          ],
          mixed: [
            'Settle whether what is being counted is a sale or an enquiry before assigning a value, since this industry contains both and they are not worth the same.',
          ],
          unknown: [
            'Settle what is being counted before assigning a value to it. A sale and an enquiry are not worth the same, and this file does not say which one the account records.',
          ],
        },
        extraRequiredNextData: [
          'Confirmation of whether the value is sent with each event or set as a fixed figure on the event.',
        ],
      },
    },
  },

  DUPLICATE_CAMPAIGN_ROWS: {
    code: 'REC_RESOLVE_DUPLICATE_ROWS',
    thresholdKind: 'hard_constraint',
    title: 'Resolve duplicated campaign rows before trusting the totals',
    problem:
      'The same campaign appears on more than one row. Depending on how the report was exported those rows may be legitimate splits of one campaign or a genuine duplication, and the two cases produce very different totals.',
    expectedOutcome:
      'Settling whether the repeated rows are splits or duplicates decides whether the totals in this report can be trusted at all. Every figure derived from them inherits that answer.',
    priority: { floor: 'medium' },
    limitations: [
      'The CSV cannot say whether repeated rows were intended or produced in error.',
      'Where rows were summed, any double counting is carried into every total built on them.',
    ],
    requiredNextData: [
      {
        google_ads:
          'A re-export at campaign level with no segments applied, so the row count can be compared against this file.',
        meta_ads:
          'A re-export at campaign level with no breakdowns applied, so the row count can be compared against this file.',
      },
      {
        google_ads:
          'A statement of what the original export was segmented by, if anything.',
        meta_ads:
          'A statement of what the original export was broken down by, if anything.',
      },
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Re-export the report with no segments applied and compare the row count against this file.',
          'Check whether the repeated rows differ by date, device, network or ad group. If they do, they are segments rather than duplicates.',
          'Compare the account total in the interface against the total in this file to see which one is right.',
        ],
        extraRequiredNextData: [
          'The account totals from the Google Ads interface for the same period, which decide which row count is right.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Re-export at campaign level with no breakdowns applied and compare the row count against this file.',
          'Check whether the repeated rows differ by date, ad set or delivery breakdown. If they do, they are breakdowns rather than duplicates.',
          'Compare the account total in Ads Manager against the total in this file to see which one is right.',
        ],
        extraRequiredNextData: [
          'The account totals from Ads Manager for the same period, which decide which row count is right.',
        ],
      },
    },
  },

  INVALID_NUMERIC_VALUES: {
    code: 'REC_RE_EXPORT_CLEAN_REPORT',
    thresholdKind: 'hard_constraint',
    title: 'Re-export the report with readable numeric values',
    problem:
      'Some cells that should hold numbers could not be read as numbers. Those cells are treated as unavailable rather than as zero, which keeps the figures honest but leaves holes in the comparison.',
    expectedOutcome:
      'A clean export is what lets the affected campaigns be judged at all. Until then they are reported as unavailable, which is accurate but incomplete.',
    priority: { floor: 'medium' },
    limitations: [
      'Unreadable cells are left unavailable and are never replaced with a substitute figure.',
      'The affected campaigns are excluded from any comparison that needs the missing metric.',
    ],
    requiredNextData: [
      'A re-export as CSV without currency symbols, thousands separators or locale-specific decimal marks.',
      'Confirmation that the export covers the whole period intended rather than a partially filled range.',
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Re-export as CSV without currency symbols, thousands separators or locale-specific decimal marks where the export allows it.',
          'Check for placeholder characters, such as a dash standing in for no data.',
          'Export from the report editor rather than copying out of a spreadsheet, which can reformat numbers on the way.',
          'Confirm the export covers the whole period you intended rather than a partially filled range.',
        ],
        extraRequiredNextData: [
          'An export taken from the report editor rather than copied out of a spreadsheet, which can reformat numbers on the way.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Re-export as CSV without currency symbols, thousands separators or locale-specific decimal marks where the export allows it.',
          'Check for placeholder characters, such as a dash standing in for no data.',
          'Export directly from Ads Manager rather than copying out of a spreadsheet, which can reformat numbers on the way.',
          'Confirm the export covers the whole period you intended rather than a partially filled range.',
        ],
        extraRequiredNextData: [
          'An export taken directly from Ads Manager rather than copied out of a spreadsheet, which can reformat numbers on the way.',
        ],
      },
    },
  },

  NEGATIVE_VALUES: {
    code: 'REC_VERIFY_NEGATIVE_VALUES',
    thresholdKind: 'hard_constraint',
    title: 'Verify rows carrying negative values',
    problem:
      'One or more rows hold negative figures where a negative cannot occur naturally. A refund, a billing adjustment and an export artefact all produce the same minus sign, and they are not the same thing.',
    expectedOutcome:
      'Explaining the negatives decides whether the totals need correcting or merely annotating. Left unexplained, they quietly distort every sum they feed into.',
    limitations: [
      'The export does not distinguish a credit or adjustment from a reporting error.',
      'Totals built on these rows carry the same ambiguity forward.',
    ],
    requiredNextData: [
      'A statement of any credits or adjustments applied during the period, which an export shows only as a minus sign.',
      'The billing record for the period, so an adjustment can be told apart from a reporting error.',
    ],
    platforms: {
      google_ads: {
        suggestedActions: [
          'Check whether the negative figures correspond to spend adjustments or credits applied during the period.',
          'Re-export the same period and confirm whether the negatives reproduce.',
          'Exclude or correct the affected rows before using account totals in any comparison.',
        ],
        extraRequiredNextData: [
          'A re-export of the same period from the Google Ads interface, confirming whether the negatives reproduce.',
        ],
      },
      meta_ads: {
        suggestedActions: [
          'Check whether the negative figures correspond to billing adjustments or credits applied during the period.',
          'Re-export the same period from Ads Manager and confirm whether the negatives reproduce.',
          'Exclude or correct the affected rows before using account totals in any comparison.',
        ],
        extraRequiredNextData: [
          'A re-export of the same period from Ads Manager, confirming whether the negatives reproduce.',
        ],
      },
    },
  },
};

/** Finding code -> REC code, derived from the library so it cannot drift. */
export const FINDING_TO_RECOMMENDATION: Record<string, string> = Object.fromEntries(
  Object.entries(RECOMMENDATION_LIBRARY).map(([findingCode, definition]) => [findingCode, definition.code]),
);

export function isKnownFindingCode(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(RECOMMENDATION_LIBRARY, code);
}

/* ---------------------------------------------------------------- *
 * Priority
 * ---------------------------------------------------------------- */

const SEVERITY_TO_PRIORITY: Record<Severity, Priority> = {
  high: 'high',
  medium: 'medium',
  low: 'low',
  info: 'low',
};

const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

function priorityFor(definition: RecommendationDefinition, findings: Finding[]): Priority {
  if (definition.priority?.fixed) return definition.priority.fixed;

  // The most severe contributing finding wins.
  let priority: Priority = 'low';
  for (const finding of findings) {
    const mapped = SEVERITY_TO_PRIORITY[finding.severity] ?? 'low';
    if (PRIORITY_RANK[mapped] < PRIORITY_RANK[priority]) priority = mapped;
  }

  const floor = definition.priority?.floor;
  if (floor && PRIORITY_RANK[floor] < PRIORITY_RANK[priority]) return floor;
  return priority;
}

/* ---------------------------------------------------------------- *
 * Confidence
 * ---------------------------------------------------------------- */

/**
 * How firm this advice is — COMPUTED, never written down beside the copy.
 *
 * A confidence level typed into the library next to a sentence is just an
 * opinion in a field, and it is the same class of fabrication as a predicted
 * percentage: it asserts a calibration nobody performed. So nothing in
 * `RECOMMENDATION_LIBRARY` states a confidence. What it states is
 * `thresholdKind` — what KIND of number the rule fired on — which is a fact
 * about the rule, checkable by reading the rule. The level is derived from it.
 *
 * The rule, in full:
 *
 *   1. Score the WEAKEST fact underneath. Each contributing finding declares a
 *      `thresholdKind` (or inherits the library's, when detection has not
 *      filled it in yet). The weakest one wins, because a recommendation is
 *      only as firm as the softest thing holding it up.
 *   2. Corroboration lifts a weak score by one step. Two campaigns showing the
 *      same pattern is more than one; it is not proof.
 *   3. A threshold WE chose cannot produce firm advice, however much
 *      corroborates it. `internal_heuristic` is capped at medium. This is the
 *      spec's hard rule — "do not assign arbitrary high confidence to simple
 *      heuristic detections" — expressed as a ceiling rather than a habit, and
 *      it is what keeps a single ratio comparison at a minimum sample floor
 *      off the top of the scale no matter how the rest of the rule changes.
 *   4. Detection may LOWER the result, never raise it. A rule that knows it
 *      saw thin data says so through `Finding.confidence`; a rule that calls
 *      itself confident still cannot know whether the threshold it fired on
 *      was one we invented. Absent, it has no effect — detection is a separate
 *      engine and this field is still rolling out.
 *
 * The consequence worth stating plainly: everything in this library that rests
 * on comparing a campaign against its own account's average lands on low or
 * medium. The high-confidence advice is the advice about the data itself — a
 * missing column, a contradictory row, a duplicate, a negative impression
 * count. Those are facts the file settles on its own. As the spec puts it, a
 * hard data-quality constraint may be high confidence because the FACT is not
 * in doubt, only its cause — and every one of those recommendations is written
 * to investigate the cause rather than assert it.
 */
const THRESHOLD_CONFIDENCE_SCORE: Readonly<Record<ThresholdKind, number>> = {
  // The file contradicts itself, or a column is simply absent. Not in doubt.
  hard_constraint: 3,
  mathematical: 3,
  // Real evidence, but evidence about a population rather than this row.
  published_benchmark: 2,
  statistical: 2,
  // A number we picked. Defensible, disclosed, and not a measurement.
  internal_heuristic: 1,
};

const CONFIDENCE_SCORE: Readonly<Record<Confidence, number>> = { high: 3, medium: 2, low: 1 };
const SCORE_TO_CONFIDENCE: readonly Confidence[] = ['low', 'low', 'medium', 'high'];

/** Two findings saying the same thing is corroboration. One is not. */
const MIN_CORROBORATING_FINDINGS = 2;
/** Corroboration raises a weak score to medium and stops there. */
const CORROBORATION_CEILING = 2;
/** A threshold we chose ourselves never produces firm advice. */
const HEURISTIC_CEILING = 2;

function isConfidence(value: unknown): value is Confidence {
  return value === 'high' || value === 'medium' || value === 'low';
}

/**
 * The kind of threshold actually behind one finding.
 *
 * Detection owns this field and may not have filled it in yet, so the
 * library's own declaration is the fallback — including when detection sends a
 * kind this build does not recognise. Falling back to what we know about the
 * rule beats inferring a confidence from a word we cannot interpret.
 */
function thresholdKindFor(definition: RecommendationDefinition, finding: Finding): ThresholdKind {
  const declared = finding?.thresholdKind;
  if (typeof declared === 'string' && declared in THRESHOLD_CONFIDENCE_SCORE) return declared;
  return definition.thresholdKind;
}

/**
 * Exported so the report layer, the test suite and a reviewer can all ask the
 * same question and get the same answer.
 */
export function recommendationConfidence(definition: RecommendationDefinition, findings: Finding[]): Confidence {
  const kinds = findings.map((finding) => thresholdKindFor(definition, finding));
  if (kinds.length === 0) kinds.push(definition.thresholdKind);

  // 1. The weakest fact underneath.
  let score = Math.min(...kinds.map((kind) => THRESHOLD_CONFIDENCE_SCORE[kind]));

  // 2. Corroboration, one step, to medium at most.
  if (findings.length >= MIN_CORROBORATING_FINDINGS && score < CORROBORATION_CEILING) score += 1;

  // 3. A number we chose stays below the top of the scale. Redundant against
  //    the arithmetic above, and kept so it stays true if that arithmetic ever
  //    gains another term.
  if (kinds.includes('internal_heuristic')) score = Math.min(score, HEURISTIC_CEILING);

  // 4. Detection lowers, never raises. Absent means no opinion, not agreement.
  const declared = findings.map((finding) => finding?.confidence).filter(isConfidence);
  for (const level of declared) score = Math.min(score, CONFIDENCE_SCORE[level]);

  return SCORE_TO_CONFIDENCE[Math.max(1, Math.min(score, 3))];
}

/* ---------------------------------------------------------------- *
 * Evidence, money at stake
 * ---------------------------------------------------------------- */

/** A label that denotes money of any kind. Used to caveat an unstated currency. */
const MONEY_LABEL = /\b(cost|spend|spent|budget|cpc|cpa)\b/i;
const NOT_MONEY = /share|percent|\brate\b|%/i;

/**
 * Account-wide totals and unit costs are money, but they are not the money
 * this recommendation puts at stake: the account total repeats across every
 * finding, and a cost per click is a rate wearing a currency symbol.
 */
const NOT_AT_STAKE = /\b(account|benchmark|average|median)\b|per click|per conversion|\bcpc\b|\bcpa\b/i;

function parseAmount(value: string): number | null {
  if (typeof value !== 'string' || value.includes('%')) return null;
  const match = value.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Money visible in the evidence the user's own file produced. Used only to
 * order recommendations of equal priority — never to assert a saving.
 */
function moneyAtStake(evidence: Evidence[]): number {
  let total = 0;
  for (const item of evidence) {
    if (!item || typeof item.label !== 'string' || typeof item.value !== 'string') continue;
    if (!MONEY_LABEL.test(item.label) || NOT_MONEY.test(item.label)) continue;
    if (NOT_AT_STAKE.test(item.label)) continue;
    const amount = parseAmount(item.value);
    if (amount === null) continue;
    // A refund and a charge both put the same sum in play; the sign says which
    // direction it went, not how much is at stake.
    total += Math.abs(amount);
  }
  return total;
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed === '' || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Evidence is carried through from the findings so every recommendation traces
 * back to numbers in the user's own file. When several findings merge, the
 * campaign name is prefixed so a reader can still tell the rows apart.
 */
function mergeEvidence(findings: Finding[], limit: number): Evidence[] {
  const merged: Evidence[] = [];
  const seen = new Set<string>();
  const prefixNeeded = findings.length > 1;

  for (const finding of findings) {
    const evidence = Array.isArray(finding.evidence) ? finding.evidence : [];
    const campaigns = Array.isArray(finding.affectedCampaigns) ? finding.affectedCampaigns : [];
    const prefix = prefixNeeded && campaigns.length === 1 ? `${campaigns[0]} — ` : '';
    for (const item of evidence) {
      if (!item || typeof item.label !== 'string' || typeof item.value !== 'string') continue;
      const entry = { label: `${prefix}${item.label}`, value: item.value };
      const key = `${entry.label}\u0000${entry.value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(entry);
    }
  }

  if (merged.length <= limit) return merged;
  const kept = merged.slice(0, limit);
  kept.push({
    label: 'Further evidence',
    value: `${merged.length - limit} more rows from your file are not listed individually here.`,
  });
  return kept;
}

function describeCampaigns(campaigns: string[], maxNamed: number): string {
  if (campaigns.length <= maxNamed) return campaigns.join(', ');
  const named = campaigns.slice(0, maxNamed).join(', ');
  return `${named}, and ${campaigns.length - maxNamed} more`;
}

/* ---------------------------------------------------------------- *
 * Builder
 * ---------------------------------------------------------------- */

type Group = {
  definition: RecommendationDefinition;
  order: number;
  findings: Finding[];
};

/**
 * Build the recommendations for a set of findings.
 *
 * Two kinds of unrecognised input, deliberately handled differently:
 *
 *   - An unknown FINDING code is ignored. Detection ships its own rules and
 *     may emit a code this engine has not learned yet; inventing advice for it
 *     would be fabrication, and dropping it degrades gracefully.
 *   - An unknown PLATFORM throws. That is not data, it is a caller error, and
 *     the old behaviour returned an empty list — a report with no
 *     recommendations at all, which reads to the user as 'nothing to fix'.
 *     Silence that looks like a clean bill of health is the worst possible
 *     failure mode for this product.
 */
export function buildRecommendations(findings: Finding[], context: RecommendationContext): Recommendation[] {
  const platform = context?.platform;
  if (!isKnownPlatform(platform)) {
    throw new Error(
      `buildRecommendations: unknown platform ${JSON.stringify(platform)}. Recommendation copy is written per platform and there is nothing safe to fall back to.`,
    );
  }

  if (!Array.isArray(findings) || findings.length === 0) return [];

  const maxEvidenceItems = context?.maxEvidenceItems ?? 12;
  const maxNamedCampaigns = context?.maxNamedCampaigns ?? 8;
  const businessModel = businessModelFor(context?.industry, context?.subcategory);

  const libraryOrder = Object.keys(RECOMMENDATION_LIBRARY);
  const groups = new Map<string, Group>();

  for (const finding of findings) {
    if (!finding || typeof finding.code !== 'string') continue;
    const definition = RECOMMENDATION_LIBRARY[finding.code];
    if (!definition) continue;
    // No variant for this platform means no advice: better silent than mixed.
    if (!definition.platforms?.[platform]) continue;

    const existing = groups.get(definition.code);
    if (existing) {
      existing.findings.push(finding);
    } else {
      groups.set(definition.code, {
        definition,
        order: libraryOrder.indexOf(finding.code),
        findings: [finding],
      });
    }
  }

  const recommendations = [...groups.values()].map((group) => ({
    recommendation: toRecommendation(group, platform, businessModel, maxEvidenceItems, maxNamedCampaigns, context),
    order: group.order,
  }));

  return recommendations
    .sort((a, b) => {
      const byPriority = PRIORITY_RANK[a.recommendation.priority] - PRIORITY_RANK[b.recommendation.priority];
      if (byPriority !== 0) return byPriority;
      // Then the money the user's own file shows is at stake.
      const byMoney = moneyAtStake(b.recommendation.evidence) - moneyAtStake(a.recommendation.evidence);
      if (byMoney !== 0) return byMoney;
      return a.order - b.order;
    })
    .map((entry) => entry.recommendation);
}

/** Library copy, checked against both vocabularies before it is printed. */
function ownCopy(text: PlatformText, platform: Platform, code: string, field: string): string {
  const resolved = resolvePlatformText(text, platform);
  passesVocabularyGuard(platform, resolved, code, `library.${field}`, true);
  return resolved;
}

function toRecommendation(
  group: Group,
  platform: Platform,
  businessModel: BusinessModel,
  maxEvidenceItems: number,
  maxNamedCampaigns: number,
  context: RecommendationContext,
): Recommendation {
  const { definition, findings } = group;
  const code = definition.code;
  const variant = definition.platforms[platform];

  const campaigns = uniqueStrings(findings.flatMap((finding) => finding.affectedCampaigns ?? []));
  const evidence = mergeEvidence(findings, maxEvidenceItems);

  if (campaigns.length > 0) {
    evidence.unshift({
      label: campaigns.length === 1 ? 'Campaign affected' : `Campaigns affected (${campaigns.length})`,
      value: describeCampaigns(campaigns, maxNamedCampaigns),
    });
  }

  // The guard runs on our own sentence, not on the campaign names appended to
  // it: a user who named a campaign 'Keywords - Q4' has not written bad advice.
  const problemBase = ownCopy(definition.problem, platform, code, 'problem');
  const problem =
    campaigns.length > 0
      ? `${problemBase} Affected in this account: ${describeCampaigns(campaigns, maxNamedCampaigns)}.`
      : problemBase;

  const suggestedActions = [
    ...variant.suggestedActions,
    ...(variant.actionsByBusinessModel?.[businessModel] ?? []),
  ].filter((action) => passesVocabularyGuard(platform, action, code, 'library.suggestedActions', true));

  // The platform-specific asks lead, because they are the pointed ones: a
  // search terms export and a placement breakdown are the whole difference
  // between advice a reader can act on and a report they cannot find.
  const requiredNextData = uniqueStrings([
    ...variant.extraRequiredNextData.filter((item) =>
      passesVocabularyGuard(platform, item, code, 'library.extraRequiredNextData', true),
    ),
    ...definition.requiredNextData.map((text) => ownCopy(text, platform, code, 'requiredNextData')),
  ]);

  const limitations = uniqueStrings([
    ...definition.limitations.map((text) => ownCopy(text, platform, code, 'limitations')),
    ...(definition.limitationsByBusinessModel?.[businessModel] ?? []),
    ...(variant.extraLimitations ?? []),
    ...(definition.conversionSensitive ? [CONVERSION_MEANING[businessModel]] : []),
    // Limitations the findings themselves declared travel with the advice —
    // but only after the guard. Detection writes these, and a sentence written
    // for a Google report ('Quality Score is not visible in this export') is
    // not merely irrelevant on Meta, it names a thing the reader cannot find.
    ...findings.flatMap((finding) =>
      (finding.limitations ?? []).filter(
        (text) => typeof text === 'string' && passesVocabularyGuard(platform, text, code, finding.code, false),
      ),
    ),
    ...contextLimitations(context, evidence),
  ]);

  return {
    code,
    title: ownCopy(definition.title, platform, code, 'title'),
    priority: priorityFor(definition, findings),
    problem,
    evidence,
    suggestedActions,
    expectedOutcome: ownCopy(definition.expectedOutcome, platform, code, 'expectedOutcome'),
    limitations,
    relatedFindings: uniqueStrings(findings.map((finding) => finding.code)),
    confidence: recommendationConfidence(definition, findings),
    requiredNextData,
  };
}

function contextLimitations(context: RecommendationContext, evidence: Evidence[]): string[] {
  const out: string[] = [];
  const hasMoney = evidence.some((item) => MONEY_LABEL.test(item.label) && !NOT_MONEY.test(item.label));
  if (hasMoney && !context?.currency) {
    out.push('The export did not state a currency, so money figures are reported exactly as they appear in your file.');
  }
  if (!context?.reportingPeriod) {
    out.push('The export did not state the period it covers, so nothing here is attributed to a date range.');
  }
  return out;
}
