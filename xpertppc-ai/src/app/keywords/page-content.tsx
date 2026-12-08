'use client';

import { useState } from 'react';
import Link from 'next/link';
import { faqData } from '@/data/faqs';
import { FaqAccordion } from '@/components/faq-accordion';
import { FormField } from '@/components/form-field';
import { Callout } from '@/components/callout';
import { DataTable, type Column } from '@/components/data-table';
import { postJson, TOOLS_API_URL, messageFor } from '@/lib/api';
import { useToolRequest } from '@/lib/use-tool-request';

type Suggestion = { keyword: string; kind: 'related' | 'question'; source: string };
type Research = { note: string; suggestions: Suggestion[] };

const COLUMNS: Column<Suggestion>[] = [
  { key: 'keyword', header: 'Keyword', render: (row) => row.keyword },
  {
    key: 'kind',
    header: 'Kind',
    render: (row) => (
      <span className={`badge badge-${row.kind === 'question' ? 'info' : 'neutral'}`}>
        {row.kind === 'question' ? 'Question' : 'Related'}
      </span>
    ),
  },
  { key: 'source', header: 'Source', cellClassName: 'source-cell', render: (row) => row.source },
];

export default function KeywordsPage() {
  const [seed, setSeed] = useState('');
  const { data, error, pending, run } = useToolRequest<Research>();
  const [csvError, setCsvError] = useState('');
  const [csvPending, setCsvPending] = useState(false);

  async function downloadCsv() {
    setCsvPending(true);
    setCsvError('');
    try {
      const response = await fetch(`${TOOLS_API_URL}/api/v1/keywords/research?format=csv`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ keyword: seed, country: 'US', language: 'en' }),
      });
      // A non-OK response used to `return` silently, so the button did nothing
      // and said nothing about why.
      if (!response.ok) throw new Error(`The CSV could not be built (${response.status}).`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `keywords-${seed.trim().replace(/\s+/g, '-') || 'export'}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (cause) {
      setCsvError(messageFor(cause, 'The CSV could not be downloaded.'));
    } finally {
      setCsvPending(false);
    }
  }

  return (
    <>
      <section className="hero kw-hero">
        <div className="pg-shell">
          <p className="crumbs kw-crumbs">
            <Link href="/tools">Free tools</Link> <span aria-hidden="true">/</span> Keyword tool
          </p>

          <div className="kw-hero-grid">
            <div>
              <h1>Keyword tool</h1>
              <p className="lede">
                Suggestions come from Google search suggestions. Search volume, CPC and competition
                are not included, because this source does not provide them.
              </p>
            </div>

            <form
              className="kw-form"
              onSubmit={(event) => {
                event.preventDefault();
                void run(
                  () =>
                    postJson<Research>(
                      '/api/v1/keywords/research',
                      { keyword: seed, country: 'US', language: 'en' },
                      'No suggestions came back.',
                    ),
                  'No suggestions came back.',
                );
              }}
            >
              <FormField label="Keyword" htmlFor="keyword-seed" hint="One term to expand. Two characters or more.">
                <input
                  className="form-control"
                  id="keyword-seed"
                  name="seed"
                  placeholder="e.g. emergency plumber"
                  required
                  minLength={2}
                  value={seed}
                  onChange={(event) => setSeed(event.target.value)}
                />
              </FormField>
              <button className="btn btn-orange" type="submit" disabled={pending}>
                {pending && <span className="spinner" aria-hidden="true" />}
                {pending ? 'Searching…' : 'Find keywords'}
              </button>
            </form>
          </div>
        </div>
      </section>

      <section className="pg-shell" style={{ paddingTop: 32 }}>
        {error && <Callout tone="danger">{error}</Callout>}

        {data && (
          <div className="results-field">
            <div className="panel-header">
              <div>
                <p className="panel-eyebrow">Suggestions</p>
                <h2 className="panel-title">
                  {data.suggestions.length} keyword{data.suggestions.length === 1 ? '' : 's'} for “{seed}”
                </h2>
              </div>
              <button className="btn btn-outline btn-sm" type="button" onClick={downloadCsv} disabled={csvPending}>
                {csvPending && <span className="spinner" aria-hidden="true" />}
                {csvPending ? 'Building…' : 'Download CSV'}
              </button>
            </div>

            {csvError && <Callout tone="danger">{csvError}</Callout>}

            <Callout tone="info">{data.note}</Callout>

            <div style={{ marginTop: 16 }}>
              <DataTable
                columns={COLUMNS}
                rows={data.suggestions}
                getKey={(row, index) => `${row.keyword}-${index}`}
                caption="Keyword suggestions"
              />
            </div>
          </div>
        )}
      </section>

      <section className="pg-shell gr-pad">
        <h2 className="gr-h2">Keyword tool FAQs</h2>
        <div className="gr-faq">
          <FaqAccordion items={faqData.keywords} defaultOpen />
        </div>
      </section>
    </>
  );
}
