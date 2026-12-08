'use client';

import { useState } from 'react';
import { FormField } from '@/components/form-field';
import { Callout } from '@/components/callout';
import { CopyButton } from '@/components/copy-button';
import { buildUtm } from '@/lib/calculations';

type Fields = { url: string; source: string; medium: string; campaign: string; term: string; content: string };

const EMPTY: Fields = { url: '', source: '', medium: '', campaign: '', term: '', content: '' };

const FIELDS: { key: keyof Fields; label: string; required: boolean; hint?: string; placeholder?: string }[] = [
  { key: 'url', label: 'Website URL', required: true, placeholder: 'https://example.com/offer', hint: 'Include https://. Parameters the link already has are kept.' },
  { key: 'source', label: 'Campaign source', required: true, placeholder: 'google', hint: 'Where the traffic comes from.' },
  { key: 'medium', label: 'Campaign medium', required: true, placeholder: 'cpc', hint: 'The kind of link: cpc, email, social.' },
  { key: 'campaign', label: 'Campaign name', required: true, placeholder: 'spring-sale' },
  { key: 'term', label: 'Campaign term', required: false, placeholder: 'running+shoes' },
  { key: 'content', label: 'Campaign content', required: false, placeholder: 'hero-button' },
];

export default function UtmBuilderPage() {
  const [fields, setFields] = useState<Fields>(EMPTY);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    try {
      setResult(buildUtm(fields));
      setError('');
    } catch {
      setResult('');
      setError('Enter a full URL, including https://, plus a source, medium, and campaign name.');
    }
  }

  return (
    <>
      <section className="pg-hero">
        <div className="pg-shell">
          <p className="kicker">Build</p>
          <h1>UTM link builder</h1>
          <p className="pg-lede">
            Add tracking parameters to a link so you can see which campaign sent the visit.
            Existing parameters on the URL are kept.
          </p>
        </div>
      </section>

      <section className="pg-shell">
        <div className="workspace">
          <div className="workspace-panel">
            <p className="panel-eyebrow">Link details</p>
            <form className="calc-form" onSubmit={onSubmit}>
              {FIELDS.map((field) => (
                <FormField
                  key={field.key}
                  label={field.label}
                  htmlFor={`utm-${field.key}`}
                  optional={!field.required}
                  hint={field.hint}
                >
                  <input
                    className="form-control"
                    id={`utm-${field.key}`}
                    required={field.required}
                    placeholder={field.placeholder}
                    value={fields[field.key]}
                    onChange={(event) =>
                      setFields((current) => ({ ...current, [field.key]: event.target.value }))
                    }
                  />
                </FormField>
              ))}

              <div className="calc-actions">
                <button className="btn btn-orange" type="submit">
                  Build link
                </button>
                <button
                  className="btn btn-outline"
                  type="button"
                  onClick={() => {
                    setFields(EMPTY);
                    setResult('');
                    setError('');
                  }}
                >
                  Reset
                </button>
              </div>

              {error && <Callout tone="danger">{error}</Callout>}
            </form>
          </div>

          <div className="workspace-output">
            {result ? (
              <div className="results-field">
                <div className="panel-header">
                  <div>
                    <p className="panel-eyebrow">Tracked link</p>
                    <h2 className="panel-title">Ready to use</h2>
                  </div>
                  <CopyButton value={result} label="Copy link" />
                </div>
                <p className="code-block" style={{ margin: 0 }}>
                  {result}
                </p>
                <p className="form-field-hint" style={{ marginTop: 12 }}>
                  Paste this wherever the link is published. The parameters are read by your
                  analytics; they do not change where the link goes.
                </p>
              </div>
            ) : (
              <p className="empty-state">
                Fill in the URL, source, medium and campaign name. The tracked link appears here.
              </p>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
