'use client';

import { useState } from 'react';
import { FormField } from '@/components/form-field';
import { Callout } from '@/components/callout';
import { Tool, Out, Stat } from '@/components/tool';
import { postJson, postJsonArray } from '@/lib/api';
import { useToolRequest } from '@/lib/use-tool-request';

/**
 * Four live-page checks. Each one posts a URL or a domain to the tools API and
 * reports what came back.
 *
 * All four previously shared the same three defects: no pending state, no
 * `try`/`catch` around the request, and an error renderer that showed nothing
 * when the API answered without an `error` key. They now go through
 * `useToolRequest` and the shared client.
 */

function Pass({ ok }: { ok: boolean }) {
  return (
    <span className={`badge badge-${ok ? 'success' : 'danger'} badge-dot`}>{ok ? 'Found' : 'Missing'}</span>
  );
}

function Submit({ pending, idle, busy }: { pending: boolean; idle: string; busy: string }) {
  return (
    <button className="btn btn-orange" type="submit" disabled={pending}>
      {pending && <span className="spinner" aria-hidden="true" />}
      {pending ? busy : idle}
    </button>
  );
}

type Signal = { label: string; found: boolean; detail: string };

export function ContentEffort() {
  const [url, setUrl] = useState('');
  const { data, error, pending, run } = useToolRequest<{ signals: Signal[] }>();

  return (
    <Tool
      title="Content effort scorecard"
      lede="Fetches the page and counts the things on it. It does not say how Google will rank it."
      onSubmit={() =>
        run(
          () => postJson<{ signals: Signal[] }>('/api/v1/content-effort', { url }, 'The page could not be checked.'),
          'The page could not be checked.',
        )
      }
    >
      <FormField label="Page URL" htmlFor="content-effort-url">
        <input
          id="content-effort-url"
          className="form-control"
          type="url"
          required
          placeholder="https://example.com/page"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
      </FormField>
      <Submit pending={pending} idle="Check the page" busy="Checking…" />
      {error && <Callout tone="danger">{error}</Callout>}
      <Out label="Signals found">
        {data?.signals.map((signal) => (
            <div className="calc-card" key={signal.label}>
              <p className="calc-label">
                <Pass ok={signal.found} /> {signal.label}
              </p>
              <p className="calc-value is-text">{signal.detail}</p>
            </div>
        ))}
      </Out>
    </Tool>
  );
}

type TitleResult = { title: string; checks: { label: string; passed: boolean; detail: string }[] };

export function TitleGrader() {
  const [url, setUrl] = useState('');
  const [keyword, setKeyword] = useState('');
  const { data, error, pending, run } = useToolRequest<TitleResult>();

  return (
    <Tool
      title="Title tag grader"
      lede="Reads the title from the live page and checks it against the keyword you give."
      onSubmit={() =>
        run(
          () => postJson<TitleResult>('/api/v1/title-grade', { url, keyword }, 'The title could not be graded.'),
          'The title could not be graded.',
        )
      }
    >
      <FormField label="Page URL" htmlFor="title-url">
        <input
          id="title-url"
          className="form-control"
          type="url"
          required
          placeholder="https://example.com/page"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
      </FormField>
      <FormField label="Target keyword" htmlFor="title-keyword">
        <input
          id="title-keyword"
          className="form-control"
          required
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
      </FormField>
      <Submit pending={pending} idle="Grade the title" busy="Reading the page…" />
      {error && <Callout tone="danger">{error}</Callout>}
      <Out label="Title check">
        {data && <Stat label="Title found" value={data.title || 'None'} />}
        {data?.checks.map((check) => (
          <div className="calc-card" key={check.label}>
            <p className="calc-label">
              <Pass ok={check.passed} /> {check.label}
            </p>
            <p className="calc-value is-text">{check.detail}</p>
          </div>
        ))}
      </Out>
    </Tool>
  );
}

type Fanout = { covered: string[]; missing: string[] };

export function Fanout() {
  const [url, setUrl] = useState('');
  const [keyword, setKeyword] = useState('');
  const { data, error, pending, run } = useToolRequest<Fanout>();

  return (
    <Tool
      title="Topic coverage"
      lede="Compares the page against the searches people make for your keyword. Covered means the phrase appears on the page. It does not mean an AI assistant will cite you."
      onSubmit={() =>
        run(
          () => postJson<Fanout>('/api/v1/fanout', { url, keyword }, 'The comparison could not be run.'),
          'The comparison could not be run.',
        )
      }
    >
      <FormField label="Page URL" htmlFor="fanout-url">
        <input
          id="fanout-url"
          className="form-control"
          type="url"
          required
          placeholder="https://example.com/page"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
      </FormField>
      <FormField label="Keyword" htmlFor="fanout-keyword">
        <input
          id="fanout-keyword"
          className="form-control"
          required
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
      </FormField>
      <Submit pending={pending} idle="Compare" busy="Comparing…" />
      {error && <Callout tone="danger">{error}</Callout>}
      <Out label="Coverage">
        {data && (
          <>
            <div className="calc-card">
              <p className="calc-label">
                <span className="badge badge-success badge-dot">{data.covered.length} mentioned</span>
              </p>
              <p className="calc-value is-text">{data.covered.join(', ') || 'None of them appear on the page.'}</p>
            </div>
            <div className="calc-card">
              <p className="calc-label">
                <span className="badge badge-warning badge-dot">{data.missing.length} not mentioned</span>
              </p>
              <p className="calc-value is-text">{data.missing.join(', ') || 'Nothing is missing.'}</p>
            </div>
          </>
        )}
      </Out>
    </Tool>
  );
}

type DnsRow = { record: string; found: boolean; detail: string };

export function EmailDns() {
  const [domain, setDomain] = useState('');
  const { data, error, pending, run } = useToolRequest<DnsRow[]>();

  return (
    <Tool
      title="Email DNS check"
      lede="Looks up SPF, DKIM, and DMARC, which are public. It cannot tell you whether a mailbox provider will junk the mail."
      onSubmit={() =>
        run(
          () => postJsonArray<DnsRow>('/api/v1/email-dns', { domain }, 'The records could not be looked up.'),
          'The records could not be looked up.',
        )
      }
    >
      <FormField label="Domain" htmlFor="dns-domain" hint="The domain you send mail from, without https://.">
        <input
          id="dns-domain"
          className="form-control"
          required
          placeholder="example.com"
          value={domain}
          onChange={(event) => setDomain(event.target.value)}
        />
      </FormField>
      <Submit pending={pending} idle="Check records" busy="Looking up…" />
      {error && <Callout tone="danger">{error}</Callout>}
      <Out label="DNS records">
        {data?.map((row) => (
          <div className="calc-card" key={row.record}>
            <p className="calc-label">
              <Pass ok={row.found} /> {row.record}
            </p>
            <p className="calc-value is-text">{row.detail}</p>
          </div>
        ))}
      </Out>
    </Tool>
  );
}
