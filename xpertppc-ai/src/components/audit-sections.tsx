'use client';

import type { Analysis, AuditPayload, AuditFinding, BenchmarkComparison, ScopeRow, Severity } from '@/lib/reports';
import { describeAuditScope } from '@/lib/reports';
import { Callout, type Tone } from '@/components/callout';
import { DataTable, type Column } from '@/components/data-table';

/**
 * The audit layers, rendered beneath the existing metrics.
 *
 * Every section here follows one rule: say what we know, say what we do not,
 * and never let the second be mistaken for the first. The wording, the
 * ordering and the withholding are unchanged — what changed is that severity,
 * match precision and data quality now *look* different from one another.
 * They were all the same beige box, so a serious finding and a footnote were
 * indistinguishable across a report that runs for several screens.
 */

const CATEGORY_LABELS: Record<string, string> = {
  click_engagement: 'Click engagement',
  conversion_performance: 'Conversion performance',
  cost_efficiency: 'Cost efficiency',
  spend_distribution: 'Spend distribution',
  tracking_coverage: 'Tracking coverage',
};

const METRIC_LABELS: Record<string, string> = {
  ctr: 'Click-through rate',
  cpc: 'Cost per click',
  cpm: 'Cost per 1,000 impressions',
  conversionRate: 'Conversion rate',
  cpa: 'Cost per conversion',
  roas: 'Return on ad spend',
};

const UNAVAILABLE_REASONS: Record<string, string> = {
  metric_unavailable: 'Your export did not contain the columns needed to calculate this.',
  no_benchmark_for_market: 'No verified benchmark exists for this market yet.',
  no_benchmark_for_industry: 'No verified benchmark exists for this industry in this market.',
  no_benchmark_for_metric: 'No verified benchmark exists for this metric.',
  // Money metrics only. Dividing a rupee cost by a dollar benchmark produces a
  // clean number that means nothing, so the comparison is withheld instead.
  currency_unknown: 'No currency was stated, so this cost figure is not compared against a benchmark published in another currency.',
  currency_mismatch: 'Your currency differs from the currency this benchmark was published in, and figures are never converted at an invented rate.',
};

/**
 * Severity in words.
 *
 * The enum used to be printed raw, so the report read "high." and "medium."
 * as if those were sentences. A business owner needs to know what to do with
 * the line, not which constant produced it.
 */
const SEVERITY_LABELS: Record<Severity, string> = {
  high: 'Serious',
  medium: 'Worth fixing',
  low: 'Minor',
  info: 'For information',
};

/** The same four levels, as a visual weight rather than only as a word. */
const SEVERITY_TONE: Record<Severity, Tone> = {
  high: 'danger',
  medium: 'warning',
  low: 'info',
  info: 'neutral',
};

const SEVERITY_ORDER: Severity[] = ['high', 'medium', 'low', 'info'];

const PRIORITY_TONE: Record<string, Tone> = {
  high: 'danger',
  medium: 'warning',
  low: 'info',
};

/**
 * How far the benchmark cascade had to relax to find a record.
 *
 * `exact` and `industry` both tested the industry and found it. The other two
 * tiers never tested it, so whatever they returned describes some other
 * vertical — which is exactly how a cross-industry average once came to be
 * printed under an industry heading.
 */
const PRECISION_LABELS: Record<string, { text: string; relaxed: boolean }> = {
  exact: { text: 'Matched on market, platform, industry and campaign type', relaxed: false },
  industry: { text: 'Matched on market, platform and industry', relaxed: false },
  campaign_type: {
    text: 'Not matched on your industry — this figure covers all industries for this campaign type',
    relaxed: true,
  },
  platform_market: {
    text: 'Not matched on your industry — this figure covers all industries on this platform and market',
    relaxed: true,
  },
};

export function AuditSections({ audit }: { audit: AuditPayload }) {
  return (
    <>
      <GradeSection audit={audit} />
      <FindingsSection findings={audit.findings} />
      <BenchmarkSection audit={audit} />
      <RecommendationSection audit={audit} />
      <DataQualitySection audit={audit} />
    </>
  );
}

/**
 * The configuration, as a labelled table.
 *
 * Used in three places on purpose: under the form before an analysis runs, at
 * the top of the results beside the headline numbers, and inside the report
 * body. A number with no stated market, industry, currency and period invites
 * the reader to supply their own.
 */
export function ConfigurationSummary({
  rows,
  heading,
  note,
  notices = [],
}: {
  rows: ScopeRow[];
  heading?: string;
  note?: string;
  notices?: { message: string }[];
}) {
  return (
    <div className="config-summary">
      {heading && <p className="config-summary-heading">{heading}</p>}

      <div className="table-wrap">
        <table className="config-table">
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                <td>{row.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {note && <p className="form-field-hint config-summary-note">{note}</p>}

      {notices.length > 0 && (
        <Callout tone="warning" title="What these settings mean for the report">
          <ul className="limitations">
            {notices.map((notice, index) => (
              <li key={index}>{notice.message}</li>
            ))}
          </ul>
        </Callout>
      )}
    </div>
  );
}

function GradeSection({ audit }: { audit: AuditPayload }) {
  const { grade } = audit;
  const coverage = Math.round(grade.coverage * 100);
  const scored = grade.categories.filter((category) => category.score !== null).length;

  return (
    <section className="report-section">
      <h2>CSV performance grade</h2>

      {grade.score === null ? (
        /* Withholding is deliberate: a single number from a mostly-empty
           export would read as a verdict on the account, not the file. */
        <Callout tone="warning" title="No overall grade">
          <p>{grade.scopeNote}</p>
        </Callout>
      ) : (
        <div className="score-display">
          <div className="score-figure">
            <span className="score-grade">{grade.letter}</span>
            <span className="score-out-of">{grade.score}/100</span>
          </div>

          <div className="score-body">
            {/* The coverage figure sits beside the grade, not in a footnote.
                A letter read on its own gets mistaken for an account verdict. */}
            <p className="score-coverage">
              Partial assessment · {coverage}% of the grade could be scored
            </p>

            <div className="meter" aria-hidden="true">
              <div className="meter-fill" style={{ width: `${coverage}%` }} />
            </div>

            <p>
              {scored} of {grade.categories.length} categories could be scored from this file,
              carrying {coverage}% of the total weight. The remaining {100 - coverage}% was not
              judged, so the <strong>{grade.letter}</strong> applies only to what the CSV
              contained.
            </p>
            <p>
              This is a grade of the uploaded export, not an account health score. Search-term
              waste, Quality Score, impression share, ad strength, bidding and account structure
              are not part of it.
            </p>
          </div>
        </div>
      )}

      <ReportScope audit={audit} />

      <div className="table-wrap table-cards" style={{ marginTop: 16 }}>
        <table>
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col">Score</th>
              <th scope="col">Based on</th>
              <th scope="col">Why</th>
            </tr>
          </thead>
          <tbody>
            {grade.categories.map((category) => (
              <tr key={category.category}>
                <td data-label="Category">{CATEGORY_LABELS[category.category] ?? category.category}</td>
                <td data-label="Score">
                  {category.score === null ? (
                    <span className="badge badge-neutral">Not scored</span>
                  ) : (
                    <strong className="tabular">{category.score}</strong>
                  )}
                </td>
                <td data-label="Based on">
                  {category.basis === 'benchmark' ? (
                    <span className="badge badge-info">Industry benchmark</span>
                  ) : category.basis === 'internal' ? (
                    <span className="badge badge-neutral">This account&rsquo;s own data</span>
                  ) : (
                    <span className="badge badge-neutral">Not available</span>
                  )}
                </td>
                <td data-label="Why" className="match-cell">
                  {category.rationale}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Callout tone="neutral">{grade.scopeNote}</Callout>
    </section>
  );
}

/**
 * What this report is about: market, industry, currency, period.
 *
 * Each one is either stated or explicitly unknown. Blanks are the point — an
 * unlabelled report invites the reader to fill the gaps with assumptions.
 */
function ReportScope({ audit }: { audit: AuditPayload }) {
  return <ConfigurationSummary rows={describeAuditScope(audit)} />;
}

/**
 * The findings the detection engine actually produced.
 *
 * This section replaces a three-line list built from a separate legacy array,
 * which dropped the explanation, the evidence and the limitations and printed
 * the severity enum as its label. Findings that exist only here — a negative
 * cost row, a non-numeric value, clicks recorded against no impressions —
 * were invisible to the reader entirely.
 */
/** Stable and unique: the rule, what it was about, and its position. */
function findingKey(finding: AuditFinding, index: number): string {
  return [finding.code, finding.affectedCampaigns.join('|'), index].join('::');
}

function FindingsSection({ findings }: { findings: AuditFinding[] }) {
  if (findings.length === 0) {
    return (
      <section className="report-section">
        <h2>Findings</h2>
        <Callout tone="neutral">
          Nothing in this file triggered a finding. That is a statement about the columns this
          export contained, not a clean bill of health for the account.
        </Callout>
      </section>
    );
  }

  const ordered = [...findings].sort(
    (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity),
  );

  const counts = SEVERITY_ORDER.map((severity) => ({
    severity,
    count: ordered.filter((finding) => finding.severity === severity).length,
  })).filter((entry) => entry.count > 0);

  return (
    <section className="report-section">
      <h2>Findings</h2>

      {/* A scan path through the section, instead of a run-on sentence of
          counts separated by middots. */}
      <ul className="severity-summary">
        {counts.map((entry) => (
          <li key={entry.severity}>
            <span className={`badge badge-${SEVERITY_TONE[entry.severity]} badge-dot`}>
              {entry.count} {SEVERITY_LABELS[entry.severity].toLowerCase()}
            </span>
          </li>
        ))}
      </ul>

      {ordered.map((finding, index) => (
        /*
          One rule fires once per affected campaign, so `code` alone is not
          unique — a report with two campaigns below the account's conversion
          rate renders two LOW_CONVERSION_RATE_VS_ACCOUNT cards. React was
          dropping or duplicating them.
        */
        <article className={`finding finding-${finding.severity}`} key={findingKey(finding, index)}>
          <div className="finding-head">
            <span className={`badge badge-${SEVERITY_TONE[finding.severity]} badge-dot`}>
              {SEVERITY_LABELS[finding.severity] ?? finding.severity}
            </span>
          </div>

          <h3 className="finding-title">{finding.title}</h3>
          <p className="finding-body">{finding.explanation}</p>

          {finding.evidence.length > 0 && (
            <>
              <p className="finding-section-label">Evidence from your file</p>
              <div className="table-wrap">
                <table className="config-table">
                  <tbody>
                    {finding.evidence.map((item, itemIndex) => (
                      <tr key={`${item.label}-${itemIndex}`}>
                        <th scope="row">{item.label}</th>
                        <td>{item.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {finding.affectedCampaigns.length > 0 && (
            <p className="finding-campaigns">
              <b>Campaigns affected:</b> {finding.affectedCampaigns.join(', ')}
            </p>
          )}

          {(finding.supportingSignals ?? []).length > 0 && (
            <>
              {/*
                Numbers from findings absorbed into this one. Grouping exists
                to stop three headlines describing one problem — not to take
                the evidence away.
              */}
              <p className="finding-section-label">Also seen on this campaign</p>
              <ul className="limitations">
                {(finding.supportingSignals ?? []).map((signal) => (
                  <li key={signal.ruleId}>
                    {signal.summary}
                    {signal.evidence.length > 0 && (
                      <span style={{ display: 'block', color: '#475467', fontSize: 13 }}>
                        {signal.evidence.map((item) => `${item.label}: ${item.value}`).join(' · ')}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}

          {finding.confidenceBasis && (
            <>
              {/*
                Three questions that were previously collapsed into one word.
                A report once said it had no high-confidence evidence about an
                account where every finding was exact arithmetic — because the
                THRESHOLD was a rule of thumb and the CAUSE was unknown.
                Neither of those is a reason to doubt a division.
              */}
              <p className="finding-section-label">How much of this we know</p>
              <ul className="limitations">
                <li><b>Evidence — {finding.confidenceBasis.evidence}.</b> {finding.confidenceBasis.evidenceReason}</li>
                <li><b>Benchmark — {finding.confidenceBasis.benchmark.replace(/_/g, ' ')}.</b> {finding.confidenceBasis.benchmarkReason}</li>
                <li><b>Cause — {finding.confidenceBasis.causal}.</b> {finding.confidenceBasis.causalReason}</li>
              </ul>
            </>
          )}

          {finding.limitations.length > 0 && (
            <>
              {/* The honest part: what the CSV alone cannot establish. */}
              <p className="finding-section-label">What this cannot tell you</p>
              <ul className="limitations">
                {finding.limitations.map((limitation, limitIndex) => (
                  <li key={limitIndex}>{limitation}</li>
                ))}
              </ul>
            </>
          )}
        </article>
      ))}
    </section>
  );
}

type AvailableComparison = Extract<BenchmarkComparison, { available: true }>;

/** A signed difference, drawn relative to the benchmark rather than only stated. */
function DifferenceCell({ comparison }: { comparison: AvailableComparison }) {
  if (comparison.assessment === 'in_line') {
    return <span className="badge badge-neutral">In line</span>;
  }

  const magnitude = Math.min(Math.abs(comparison.differencePct), 100);
  const better = comparison.assessment === 'better';
  const sign = comparison.differencePct > 0 ? '+' : '';

  return (
    <span className={`compare ${better ? 'compare-better' : 'compare-worse'}`}>
      <span className="compare-track" aria-hidden="true">
        <span
          className="compare-fill"
          style={
            comparison.differencePct >= 0
              ? { left: '50%', width: `${magnitude / 2}%` }
              : { right: '50%', width: `${magnitude / 2}%` }
          }
        />
      </span>
      <span className="compare-value">
        {sign}
        {comparison.differencePct.toFixed(1)}% · {better ? 'better' : 'worse'}
      </span>
    </span>
  );
}

function BenchmarkSection({ audit }: { audit: AuditPayload }) {
  const available = audit.benchmarks.filter((b): b is AvailableComparison => b.available);
  const unavailable = audit.benchmarks.filter(
    (b): b is Extract<BenchmarkComparison, { available: false }> => !b.available,
  );
  const marketLabel = audit.context.marketLabel ?? audit.context.market;
  const relaxed = available.filter((comparison) => PRECISION_LABELS[comparison.precision]?.relaxed);

  const columns: Column<AvailableComparison>[] = [
    {
      key: 'metric',
      header: 'Metric',
      render: (row) => METRIC_LABELS[row.metric] ?? row.metric,
    },
    { key: 'actual', header: 'Your account', numeric: true, render: (row) => row.actual.toFixed(2) },
    {
      key: 'benchmark',
      header: 'Benchmark',
      numeric: true,
      render: (row) => `${row.benchmark.toFixed(2)}${row.currency ? ` ${row.currency}` : ''}`,
    },
    {
      key: 'difference',
      header: 'Difference',
      render: (row) => <DifferenceCell comparison={row} />,
    },
    {
      key: 'match',
      header: 'What was matched',
      cellClassName: 'match-cell',
      // Never silent. A relaxed match that looks like an exact one is how a
      // cross-industry average gets read as an industry figure.
      render: (row) => {
        const precision = PRECISION_LABELS[row.precision];
        return (
          <>
            {precision?.relaxed && (
              <span className="badge badge-warning badge-dot" style={{ marginBottom: 6 }}>
                Industry not matched
              </span>
            )}
            <span className="match-cell-text">
              {precision ? precision.text : `Match precision: ${row.precision}`}
            </span>
            {row.matchedIndustry && (
              <span className="match-cell-text">
                Figure describes: {row.matchedIndustry.replace(/-/g, ' ')}
              </span>
            )}
          </>
        );
      },
    },
    {
      key: 'source',
      header: 'Source',
      cellClassName: 'source-cell',
      render: (row) => (
        <>
          <a href={row.source.url} target="_blank" rel="noreferrer">
            {row.source.name}
          </a>
          <span className="match-cell-text">
            {row.source.collectionPeriod} · {row.source.methodology}
            {row.source.sampleSize !== null && <> · n={row.source.sampleSize.toLocaleString()}</>}
          </span>
        </>
      ),
    },
  ];

  return (
    <section className="report-section">
      <h2>Industry comparison</h2>

      {available.length === 0 ? (
        <Callout
          tone="warning"
          title={`No benchmark data is available for ${marketLabel}${audit.context.industry ? ' in this industry' : ''} yet.`}
        >
          {/* The alternative — borrowing a figure from another market — would
              be worse than showing nothing. */}
          <p>
            Published benchmark research for this market has not been collected to a standard we
            are willing to score against. Rather than show you a US or global figure under a{' '}
            {marketLabel} heading, this section stays empty. Everything else in the report — your
            own metrics, the findings and the recommendations — is calculated from your file and
            is unaffected.
          </p>
        </Callout>
      ) : (
        <>
          {relaxed.length > 0 && (
            <Callout tone="warning">
              {relaxed.length === 1 ? 'One figure below was' : `${relaxed.length} figures below were`}{' '}
              matched without your industry, so{' '}
              {relaxed.length === 1 ? 'it describes' : 'they describe'} advertisers across all
              industries rather than yours. Each one says so in its own row.
            </Callout>
          )}

          <DataTable
            columns={columns}
            rows={available}
            getKey={(row) => row.metric}
            caption="Your metrics compared against published benchmarks"
          />
        </>
      )}

      {unavailable.length > 0 && (
        <>
          <p className="finding-section-label">Not compared</p>
          <ul className="limitations">
            {unavailable.map((comparison) => (
              <li key={comparison.metric}>
                <b>{METRIC_LABELS[comparison.metric] ?? comparison.metric}:</b>{' '}
                {UNAVAILABLE_REASONS[comparison.reason] ?? 'Benchmark unavailable.'}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function RecommendationSection({ audit }: { audit: AuditPayload }) {
  if (audit.recommendations.length === 0) return null;

  return (
    <section className="report-section">
      <h2>What to do next</h2>

      {audit.recommendations.map((rec) => (
        <article className={`finding finding-${rec.priority}`} key={rec.code}>
          <div className="finding-head">
            <span className={`badge badge-${PRIORITY_TONE[rec.priority] ?? 'neutral'} badge-dot`}>
              {rec.priority} priority
            </span>
          </div>

          <h3 className="finding-title">{rec.title}</h3>
          <p className="finding-body">{rec.problem}</p>

          {rec.evidence.length > 0 && (
            <>
              <p className="finding-section-label">Evidence from your file</p>
              <ul className="limitations">
                {rec.evidence.map((item, index) => (
                  <li key={index}>
                    {item.label}: {item.value}
                  </li>
                ))}
              </ul>
            </>
          )}

          <p className="finding-section-label">Suggested actions</p>
          <ul className="limitations">
            {rec.suggestedActions.map((action, index) => (
              <li key={index}>{action}</li>
            ))}
          </ul>

          <p className="finding-outcome">{rec.expectedOutcome}</p>

          {rec.limitations.length > 0 && (
            <>
              {/* The honest part: what this advice cannot know. */}
              <p className="finding-section-label">What this cannot tell you</p>
              <ul className="limitations">
                {rec.limitations.map((limitation, index) => (
                  <li key={index}>{limitation}</li>
                ))}
              </ul>
            </>
          )}
        </article>
      ))}
    </section>
  );
}

function DataQualitySection({ audit }: { audit: AuditPayload }) {
  return (
    <section className="report-section">
      <h2>Data quality and scope</h2>

      {audit.dataWarnings.length > 0 && (
        <Callout tone="warning" title="What was wrong with the file">
          <ul className="limitations">
            {audit.dataWarnings.map((warning) => (
              <li key={warning.code}>
                {warning.message}
                {warning.affectedCampaigns && warning.affectedCampaigns.length > 0 && (
                  <> ({warning.affectedCampaigns.join(', ')})</>
                )}
              </li>
            ))}
          </ul>
        </Callout>
      )}

      <Callout tone="neutral">{audit.scopeNote}</Callout>

      <p className="report-provenance">
        Benchmark dataset {audit.datasetVersion} · generated{' '}
        {new Date(audit.generatedAt).toLocaleString()}
      </p>
    </section>
  );
}

/**
 * The flat findings list, kept only for reports stored before the audit
 * layers existed. New reports never reach this: `audit.findings` carries the
 * same detections with their evidence and their limitations.
 */
export function LegacyFindings({ analysis }: { analysis: Analysis }) {
  return (
    <section className="report-section">
      <h2>Findings</h2>
      {analysis.findings.length === 0 ? (
        <Callout tone="neutral">No issues found in the columns this file contained.</Callout>
      ) : (
        <ul className="limitations">
          {analysis.findings.map((finding, index) => (
            <li key={index}>
              {finding.campaign}: {finding.message}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
