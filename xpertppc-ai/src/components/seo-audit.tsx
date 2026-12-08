'use client';

import { useState } from 'react';
import { FormField } from '@/components/form-field';
import { Callout } from '@/components/callout';
import { postJson } from '@/lib/api';
import { useToolRequest } from '@/lib/use-tool-request';

type AuditIssue = {
  title: string;
  status: 'fail' | 'warn';
  priority: 'high' | 'medium' | 'low';
  category: string;
  found: string;
  fix: string | null;
};

type Audit = {
  url: string;
  score: number;
  grade: string;
  categories: { name: string; score: number; grade: string }[];
  issues: AuditIssue[];
  passed: number;
};

const PRIORITY_ORDER: AuditIssue['priority'][] = ['high', 'medium', 'low'];

const PRIORITY_LABEL: Record<AuditIssue['priority'], string> = {
  high: 'Fix first',
  medium: 'Worth fixing',
  low: 'Minor',
};

const PRIORITY_TONE: Record<AuditIssue['priority'], 'danger' | 'warning' | 'info'> = {
  high: 'danger',
  medium: 'warning',
  low: 'info',
};

/** A score out of 100 reads differently at 92 than at 41; the bar says which. */
function scoreTone(score: number): 'success' | 'warning' | 'danger' {
  if (score >= 80) return 'success';
  if (score >= 50) return 'warning';
  return 'danger';
}

export function SeoAudit() {
  const [url, setUrl] = useState('');
  const { data, error, pending, run } = useToolRequest<Audit>();

  return (
    <section className="pg-shell">
      <div className="workspace">
        <div className="workspace-panel">
          <p className="panel-eyebrow">Audit a page</p>
          <form
            className="tool-form"
            onSubmit={(event) => {
              event.preventDefault();
              void run(
                () => postJson<Audit>('/api/v1/seo/audit', { url }, 'The audit failed.'),
                'The audit failed.',
              );
            }}
          >
            <FormField
              label="Website URL"
              htmlFor="audit-url"
              hint="A public address. Localhost and private network ranges are refused."
            >
              <input
                id="audit-url"
                className="form-control"
                type="url"
                required
                placeholder="https://example.com"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
              />
            </FormField>
            <button className="btn btn-orange" type="submit" disabled={pending}>
              {pending && <span className="spinner" aria-hidden="true" />}
              {pending ? 'Auditing…' : 'Audit this site'}
            </button>
            {error && <Callout tone="danger">{error}</Callout>}
          </form>
        </div>

        <div className="workspace-output">
          {!data && !pending && (
            <p className="empty-state">
              Enter a public URL. The audit runs against the live page, and no score is shown that
              the audit did not produce.
            </p>
          )}

          {pending && (
            <div className="results-field" aria-busy="true">
              <div className="skeleton" style={{ height: 128, borderRadius: 14 }} />
              <div className="metric-grid" style={{ marginTop: 16 }}>
                {[0, 1, 2].map((index) => (
                  <div className="skeleton" key={index} style={{ height: 86, borderRadius: 10 }} />
                ))}
              </div>
            </div>
          )}

          {data && (
            <div className="stack-lg">
              <div className="score-display">
                <div className="score-figure">
                  <span className="score-grade">{data.grade}</span>
                  <span className="score-out-of">{data.score}/100</span>
                </div>
                <div className="score-body">
                  <div className="meter" aria-hidden="true">
                    <div className="meter-fill" style={{ width: `${Math.max(0, Math.min(100, data.score))}%` }} />
                  </div>
                  <p style={{ marginTop: 12 }}>
                    <strong>{data.passed}</strong> checks passed · <strong>{data.issues.length}</strong>{' '}
                    still to fix
                  </p>
                  <p style={{ fontSize: 13, wordBreak: 'break-all' }}>{data.url}</p>
                </div>
              </div>

              <div>
                <h2 className="panel-title" style={{ marginBottom: 12 }}>
                  By category
                </h2>
                <div className="metric-grid">
                  {data.categories.map((category) => (
                    <div className="metric" key={category.name}>
                      <p className="metric-label">{category.name}</p>
                      <p className="metric-value">
                        {category.score}
                        <span className="unit">/100 · {category.grade}</span>
                      </p>
                      <div className={`meter meter-on-light meter-${scoreTone(category.score)}`} aria-hidden="true">
                        <div
                          className="meter-fill"
                          style={{ width: `${Math.max(0, Math.min(100, category.score))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h2 className="panel-title" style={{ marginBottom: 12 }}>
                  What to fix
                </h2>

                {data.issues.length === 0 ? (
                  <Callout tone="success">
                    No failing checks. That covers the checks this audit runs, not everything that
                    could affect the page.
                  </Callout>
                ) : (
                  <div className="stack-sm">
                    {/* Ordered by priority: the previous list printed them in
                        whatever order the API returned, prefixed with the raw
                        enum ("high.") as if that were a sentence. */}
                    {PRIORITY_ORDER.flatMap((priority) =>
                      data.issues
                        .filter((issue) => issue.priority === priority)
                        .map((issue) => (
                          <article className={`finding finding-${priority}`} key={`${priority}-${issue.title}`}>
                            <div className="finding-head">
                              <span className={`badge badge-${PRIORITY_TONE[priority]} badge-dot`}>
                                {PRIORITY_LABEL[priority]}
                              </span>
                              <span className="badge badge-neutral">{issue.category}</span>
                            </div>
                            <h3 className="finding-title">{issue.title}</h3>
                            <p style={{ color: 'var(--text-secondary)', margin: '8px 0 0' }}>{issue.found}</p>
                            {issue.fix && (
                              <>
                                <p className="finding-section-label">How to fix it</p>
                                <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{issue.fix}</p>
                              </>
                            )}
                          </article>
                        )),
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
