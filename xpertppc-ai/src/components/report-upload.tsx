'use client';

import { useEffect, useState } from 'react';
import { FormField } from '@/components/form-field';
import Link from 'next/link';
import {
  analyzeReport, describeAuditScope, describeSelection, downloadReportPdf,
  fetchRegistry, findIndustryOption, formatNumber, formatMoney, ApiError, SUMMARY_METRICS,
  type Analysis, type AnalyzeOptions, type ConfigurationIssue,
  type Selection, type ToolRegistry,
} from '@/lib/reports';
import { AuditSections, ConfigurationSummary, LegacyFindings } from '@/components/audit-sections';

const EMPTY_SELECTION: Selection = {
  market: '',
  industry: '',
  subcategory: '',
  currency: '',
  reportingPeriod: '',
};

/**
 * One analysis, bound to the exact inputs that produced it.
 *
 * The selection and the file are stored WITH the result rather than read from
 * the form at render time. The form is editable after a run; these are not, so
 * they are the only safe thing to label the numbers with.
 */
type Run = {
  analysis: Analysis;
  selection: Selection;
  file: File;
  reportId: string | null;
};

function optionsFrom(selection: Selection): AnalyzeOptions {
  return {
    market: selection.market,
    industry: selection.industry || null,
    subcategory: selection.subcategory || null,
    currency: selection.currency || null,
    reportingPeriod: selection.reportingPeriod.trim() || null,
  };
}

function messageFor(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) return cause.message;
  if (cause instanceof Error) return cause.message;
  return fallback;
}

/** Save a blob the browser already holds, without racing the download. */
function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking in the same tick cancelled the download in some engines, which
  // read the object URL asynchronously after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function ReportUpload({ platform, intro }: { platform: 'google-ads' | 'meta-ads'; intro: string }) {
  // The markets, industries and currencies come from the API's registry. The
  // page used to keep its own copy of both lists; that copy had drifted, and
  // an unrecognised industry is now rejected rather than quietly ignored.
  const [registry, setRegistry] = useState<ToolRegistry | null>(null);
  const [registryError, setRegistryError] = useState<string>('');
  const [registryLoading, setRegistryLoading] = useState(true);
  const [registryAttempt, setRegistryAttempt] = useState(0);

  const [file, setFile] = useState<File | null>(null);
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);

  const [run, setRun] = useState<Run | null>(null);
  /**
   * The currency the REPORT was produced under — read from the response, not
   * from the form, which the user may have changed since. A money figure
   * printed without its unit ("Avg. CPC 0.9") says nothing.
   */
  const auditCurrency = run?.analysis.audit?.context.currency ?? null;
  // What was discarded and why, so a cleared report is explained rather than
  // just gone. Holds the saved-report id of the discarded run when there was one.
  const [discarded, setDiscarded] = useState<{ reason: 'settings' | 'file'; reportId: string | null } | null>(null);

  const [error, setError] = useState('');
  const [issues, setIssues] = useState<ConfigurationIssue[]>([]);
  const [canRetry, setCanRetry] = useState(false);
  const [pending, setPending] = useState(false);

  const [pdfError, setPdfError] = useState('');
  const [pdfPending, setPdfPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setRegistryLoading(true);
    setRegistryError('');
    fetchRegistry(controller.signal)
      .then((fetched) => {
        setRegistry(fetched);
        // Default to the first market the API offers rather than to a slug
        // hardcoded here, which is how the second taxonomy started.
        setSelection((current) => (current.market ? current : { ...current, market: fetched.markets[0].id }));
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setRegistryError(messageFor(cause, 'The market and industry lists could not be loaded.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setRegistryLoading(false);
      });
    return () => controller.abort();
  }, [registryAttempt]);

  /**
   * A result must not outlive the configuration that produced it.
   *
   * Every change to the form or the file goes through here, so there is no
   * path by which the numbers on screen can belong to one configuration while
   * the form above states another. Clearing is chosen over marking the result
   * stale because a stale banner only works if it is read, and these results
   * run for several screens below it. The discarded run is not lost: it was
   * saved, and the notice links to it.
   */
  function invalidate(reason: 'settings' | 'file') {
    if (run) setDiscarded({ reason, reportId: run.reportId });
    setRun(null);
    setPdfError('');
  }

  function updateSelection(patch: Partial<Selection>) {
    setSelection((current) => ({ ...current, ...patch }));
    setIssues([]);
    invalidate('settings');
  }

  function onIndustryChange(value: string) {
    // The subcategory belongs to the industry above it. Keeping the old one
    // would submit "Automotive / Dental practice" to a server that rejects it.
    updateSelection({ industry: value, subcategory: '' });
  }

  async function runAnalysis(selectedFile: File, chosen: Selection) {
    setPending(true);
    setError('');
    setIssues([]);
    setCanRetry(false);
    try {
      const analysis = await analyzeReport(platform, selectedFile, optionsFrom(chosen));
      setRun({ analysis, selection: chosen, file: selectedFile, reportId: analysis.reportId ?? null });
      setDiscarded(null);
    } catch (cause) {
      setRun(null);
      setError(messageFor(cause, 'The report could not be analyzed.'));
      if (cause instanceof ApiError) {
        setIssues(cause.issues);
        setCanRetry(cause.retryable);
      }
    } finally {
      setPending(false);
    }
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!file) return;
    await runAnalysis(file, selection);
  }

  async function onDownloadPdf() {
    if (!run) return;
    setPdfPending(true);
    setPdfError('');
    try {
      const blob = await downloadReportPdf({
        platform,
        file: run.file,
        options: optionsFrom(run.selection),
        reportId: run.reportId,
      });
      saveBlob(blob, 'xpertppc-report.pdf');
    } catch (cause) {
      // An unhandled rejection here used to leave the button looking dead.
      setPdfError(messageFor(cause, 'The PDF could not be created.'));
    } finally {
      setPdfPending(false);
    }
  }

  const industry = findIndustryOption(registry, selection.industry);
  const needsSubcategory = (industry?.subcategories.length ?? 0) > 0;
  const market = registry?.markets.find((entry) => entry.id === selection.market) ?? null;
  const issueFor = (field: string) => issues.find((entry) => entry.field === field)?.message ?? null;

  if (registryLoading) {
    return (
      <section className="pg-shell" style={{ paddingBottom: 64 }}>
        <p className="pg-lede">{intro}</p>
        <p className="note" style={{ marginTop: 24 }}>Loading the market and industry lists…</p>
      </section>
    );
  }

  if (!registry) {
    return (
      <section className="pg-shell" style={{ paddingBottom: 64 }}>
        <p className="pg-lede">{intro}</p>
        {/* No local copy of the lists is offered on purpose. The industry
            decides which benchmarks your numbers are compared against, and a
            list this page guessed at could be out of step with the one the
            server will accept — producing either a rejected upload or a
            comparison against the wrong set of advertisers. */}
        <div className="note" style={{ marginTop: 24 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>This tool is temporarily unavailable.</p>
          <p style={{ margin: '8px 0 0', lineHeight: 1.5 }}>
            The list of markets and industries comes from our analysis service, and it could not be
            reached. {registryError}
          </p>
          <p style={{ margin: '8px 0 0', lineHeight: 1.5 }}>
            Analysis is held back rather than run without that list, because the industry you choose
            decides which benchmarks your figures are compared against. Guessing at it here would
            risk comparing your account against the wrong set of advertisers.
          </p>
          <button
            className="btn btn-outline"
            type="button"
            style={{ marginTop: 14 }}
            onClick={() => setRegistryAttempt((count) => count + 1)}
          >
            Try again
          </button>
        </div>
      </section>
    );
  }

  const scopeRows = run
    ? run.analysis.audit
      ? describeAuditScope(run.analysis.audit)
      : describeSelection(run.selection, registry)
    : [];

  return (
    <section className="pg-shell" style={{ paddingBottom: 64 }}>
      <p className="pg-lede">{intro}</p>
      <form className="tool-form" onSubmit={onSubmit}>
        <FormField
          label="Market"
          htmlFor={`market-${platform}`}
          hint="Benchmarks are never borrowed across markets. If none exist for your market, the report says so."
        >
          <select
            id={`market-${platform}`}
            className="form-control"
            value={selection.market}
            onChange={(event) => updateSelection({ market: event.target.value })}
          >
            {registry.markets.map((entry) => (
              <option key={entry.id} value={entry.id}>{entry.label}</option>
            ))}
          </select>
          <FieldIssue message={issueFor('market')} />
          {/* Said before the upload, not after it. "No benchmarks exist for
              this market" is a surprise at the bottom of a finished report. */}
          {market?.coverage === 'none' && market.unavailableReason && (
            <small className="form-field-hint">
              No industry comparison is available for {market.label}. {market.unavailableReason}
            </small>
          )}
        </FormField>

        <FormField
          label="Industry"
          htmlFor={`industry-${platform}`}
          hint="Optional. Without it, only broader cross-industry benchmarks can be matched."
        >
          <select
            id={`industry-${platform}`}
            className="form-control"
            value={selection.industry}
            onChange={(event) => onIndustryChange(event.target.value)}
          >
            <option value="">Not specified</option>
            {registry.industries.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
          <FieldIssue message={issueFor('industry')} />
        </FormField>

        {needsSubcategory && industry && (
          <FormField
            label={`${industry.label} — which type?`}
            htmlFor={`subcategory-${platform}`}
            hint={
              industry.subcategories.find((entry) => entry.distinction)?.distinction ??
              'These are benchmarked separately because their cost per customer is not the same quantity.'
            }
          >
            <select
              id={`subcategory-${platform}`}
              className="form-control"
              value={selection.subcategory}
              required
              onChange={(event) => updateSelection({ subcategory: event.target.value })}
            >
              <option value="">Choose one</option>
              {industry.subcategories.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.label}</option>
              ))}
            </select>
            <FieldIssue message={issueFor('subcategory')} />
          </FormField>
        )}

        <FormField
          label="Currency"
          htmlFor={`currency-${platform}`}
          hint="Optional. Cost benchmarks are published in USD and are only compared when your currency matches. Leave this blank and cost figures are shown exactly as your file reports them, uncompared."
        >
          <select
            id={`currency-${platform}`}
            className="form-control"
            value={selection.currency}
            onChange={(event) => updateSelection({ currency: event.target.value })}
          >
            <option value="">Not specified</option>
            {registry.currencies.map((item) => (
              <option key={item.code} value={item.code}>{item.code} — {item.label}</option>
            ))}
          </select>
          <FieldIssue message={issueFor('currency')} />
        </FormField>

        <FormField
          label="Reporting period"
          htmlFor={`period-${platform}`}
          hint="Optional. Read from the file when it contains dates. If neither says, the report states the period as unknown rather than assuming one."
        >
          <input
            id={`period-${platform}`}
            className="form-control"
            type="text"
            placeholder="e.g. 1 Nov 2026 – 30 Nov 2026"
            value={selection.reportingPeriod}
            onChange={(event) => updateSelection({ reportingPeriod: event.target.value })}
          />
          <FieldIssue message={issueFor('reportingPeriod')} />
        </FormField>

        <FormField label="Campaign report (CSV)" htmlFor={`report-${platform}`}>
          <input
            id={`report-${platform}`}
            className="form-control"
            type="file"
            accept=".csv,text/csv"
            required
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              invalidate('file');
            }}
          />
          {file && <small className="form-field-hint">Selected: {file.name}</small>}
        </FormField>

        {/* The configuration is confirmable before it is used, not only after
            the report has been produced under it. */}
        <ConfigurationSummary
          heading="Check this before you run the report"
          rows={describeSelection(selection, registry)}
          note="Every figure in the report is produced under these settings and labelled with them."
        />

        <div>
          <button className="btn btn-orange" type="submit" disabled={pending}>
            {pending ? 'Reading report…' : 'Analyze report'}
          </button>
        </div>

        {error && (
          <div className="note">
            <p style={{ margin: 0 }}>{error}</p>
            {issues.length > 0 && (
              <ul style={{ margin: '8px 0 0' }}>
                {issues.map((issue, index) => <li key={`${issue.field}-${index}`}>{issue.message}</li>)}
              </ul>
            )}
            {canRetry && (
              <button
                className="btn btn-outline"
                type="button"
                style={{ marginTop: 12 }}
                disabled={pending || !file}
                onClick={() => { if (file) void runAnalysis(file, selection); }}
              >
                Try again
              </button>
            )}
          </div>
        )}

        {discarded && !run && (
          <div className="note">
            <p style={{ margin: 0 }}>
              {discarded.reason === 'file'
                ? 'The previous report was cleared because a different file was selected.'
                : 'The previous report was cleared because the settings changed.'}{' '}
              Run the analysis again to see the numbers under the settings now shown above.
            </p>
            {discarded.reportId && (
              <p style={{ margin: '8px 0 0' }}>
                The previous report is still saved:{' '}
                <Link href={`/reports/${discarded.reportId}`}>open it as it was</Link>.
              </p>
            )}
          </div>
        )}
      </form>

      {run && (
        <div style={{ marginTop: 32 }}>
          {/* The configuration sits with the numbers, not only several screens
              down inside the report body. */}
          <ConfigurationSummary
            heading="These figures were produced under:"
            rows={scopeRows}
            notices={run.analysis.audit?.configurationNotices ?? []}
          />

          <div className="grid-3" style={{ marginTop: 16 }}>
            {SUMMARY_METRICS.map((metric) => (
              <div className="note" key={metric.key}>
                <p style={{ margin: 0 }}>{metric.label}</p>
                <p style={{ fontSize: 28, margin: '8px 0' }}>
                  {metric.money
                    ? formatMoney(run.analysis.summary[metric.key] as number | null, auditCurrency, metric.digits)
                    : formatNumber(run.analysis.summary[metric.key] as number | null, metric.digits)}
                  {metric.suffix ?? ''}
                </p>
              </div>
            ))}
          </div>

          <div className="table-wrap" style={{ marginTop: 24 }}>
            <table>
              <tbody>
                <tr>
                  {[
                    'Campaign',
                    auditCurrency ? `Cost (${auditCurrency})` : 'Cost',
                    'Clicks',
                    'CTR',
                    'Conversions',
                    auditCurrency ? `CPA (${auditCurrency})` : 'CPA',
                    'ROAS',
                  ].map((heading) => (
                    <th key={heading}>{heading}</th>
                  ))}
                </tr>
                {run.analysis.campaigns.map((campaign) => (
                  <tr key={campaign.name}>
                    <td>{campaign.name}</td>
                    <td>{formatNumber(campaign.cost, 2)}</td>
                    <td>{formatNumber(campaign.clicks)}</td>
                    <td>{formatNumber(campaign.ctr, 2)}%</td>
                    <td>{formatNumber(campaign.conversions)}</td>
                    <td>{formatNumber(campaign.cpa, 2)}</td>
                    <td>{formatNumber(campaign.roas, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2>Limits of this report</h2>
          <ul>
            {run.analysis.limitations.map((limitation) => (
              <li key={limitation}>{limitation}</li>
            ))}
          </ul>

          {/* The full findings live in `audit.findings`, with their evidence
              and their limitations. The flat list below is only reached by a
              stored report produced before the audit layers existed. */}
          {run.analysis.audit ? (
            <AuditSections audit={run.analysis.audit} />
          ) : (
            <LegacyFindings analysis={run.analysis} />
          )}

          <div style={{ marginTop: 24 }}>
            <button className="btn btn-outline" type="button" onClick={onDownloadPdf} disabled={pdfPending}>
              {pdfPending ? 'Preparing PDF…' : 'Download PDF'}
            </button>
            {/* The failure is reported where the button is. An error paragraph
                at the top of a report this long is a change nobody sees. */}
            {pdfError && <p className="note" style={{ marginTop: 12 }}>{pdfError}</p>}
          </div>

          {run.reportId && (
            <p className="note" style={{ marginTop: 12 }}>
              Saved for 30 days. <Link href={`/reports/${run.reportId}`}>Open this report again</Link>
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function FieldIssue({ message }: { message: string | null }) {
  if (!message) return null;
  return <small className="form-field-hint" style={{ color: '#b3261e' }}>{message}</small>;
}
