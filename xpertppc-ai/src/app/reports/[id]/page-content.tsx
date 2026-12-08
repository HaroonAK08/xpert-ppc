'use client';

import { useEffect, useState } from 'react';
import {
  describeAuditScope, fetchReport, formatNumber, formatMoney, ApiError, SUMMARY_METRICS,
  type StoredReport,
} from '@/lib/reports';
import { AuditSections, ConfigurationSummary, LegacyFindings } from '@/components/audit-sections';


export default function ReportPage({ id }: { id: string }) {
  const [report, setReport] = useState<StoredReport | null>(null);
  const [error, setError] = useState('');
  const [canRetry, setCanRetry] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError('');
    fetchReport(id)
      .then((fetched) => { if (!cancelled) setReport(fetched); })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : 'Report not found.');
        setCanRetry(cause instanceof ApiError && cause.retryable);
      });
    return () => { cancelled = true; };
  }, [id, attempt]);

  if (error) {
    return (
      <section className="pg-shell" style={{ padding: '48px 0' }}>
        <div className="note">
          <p style={{ margin: 0 }}>{error}</p>
          {canRetry && (
            <button
              className="btn btn-outline"
              type="button"
              style={{ marginTop: 12 }}
              onClick={() => setAttempt((count) => count + 1)}
            >
              Try again
            </button>
          )}
        </div>
      </section>
    );
  }
  if (!report) return <section className="pg-shell" style={{ padding: '48px 0' }}><p>Loading report…</p></section>;

  const { result } = report;
  // From the stored payload, so a reopened report labels its money exactly as
  // the original did.
  const auditCurrency = result.audit?.context.currency ?? null;
  return (
    <section className="pg-shell" style={{ padding: '48px 0 64px' }}>
      <h1>{report.title}</h1>
      <p>Saved {new Date(report.createdAt).toLocaleDateString()} · {report.tool}</p>

      {/* The configuration belongs with the numbers here too. A shared link is
          read by someone who never saw the form that produced it. */}
      {result.audit ? (
        <ConfigurationSummary
          heading="These figures were produced under:"
          rows={describeAuditScope(result.audit)}
          notices={result.audit.configurationNotices ?? []}
        />
      ) : (
        <p className="note">
          This report was saved before the market, industry and currency were recorded with it, so
          the settings it was produced under are not known.
        </p>
      )}

      {/* The same nine tiles as the live report. This page used to show six,
          so a shared link quietly lost impressions, conversion rate and CPC. */}
      <div className="grid-3" style={{ marginTop: 16 }}>
        {SUMMARY_METRICS.map((metric) => (
          <div className="note" key={metric.key}>
            <p style={{ margin: 0 }}>{metric.label}</p>
            <p style={{ fontSize: 28, margin: '8px 0' }}>
              {metric.money
                ? formatMoney(result.summary[metric.key] as number | null, auditCurrency, metric.digits)
                : formatNumber(result.summary[metric.key] as number | null, metric.digits)}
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
            {result.campaigns.map((campaign) => (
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
        {result.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}
      </ul>

      {/* The saved copy shows the same audit the uploader saw, so a shared
          link is not a thinner report than the one it came from. */}
      {result.audit ? <AuditSections audit={result.audit} /> : <LegacyFindings analysis={result} />}
    </section>
  );
}
