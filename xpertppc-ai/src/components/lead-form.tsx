'use client';

import { useState } from 'react';
import { FormField } from '@/components/form-field';
import { Callout } from '@/components/callout';

/**
 * The lead engine, not the tools API. Its own variable so repointing leads does
 * not move the grader/keyword endpoints, which still belong to the tools API.
 */
const LEAD_ENGINE_URL = process.env.NEXT_PUBLIC_LEAD_ENGINE_URL ?? 'http://localhost:4100';

const SERVICES = ['Google Ads management', 'Meta Ads management', 'SEO', 'Keyword strategy', 'Not sure yet'];

type Status = { tone: 'success' | 'danger'; message: string } | null;

export function LeadForm({ sourceTool, heading }: { sourceTool: string; heading: string }) {
  const [fields, setFields] = useState({ name: '', email: '', company: '', service: SERVICES[0], message: '' });
  const [consentMarketing, setConsentMarketing] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setStatus(null);
    setPending(true);
    try {
      const response = await fetch(`${LEAD_ENGINE_URL}/api/v1/capture`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // consentMarketing is only ever sent when the box is actually ticked.
        // Submitting this form is a request for a reply, not permission to market.
        body: JSON.stringify({ ...fields, sourceTool, consentMarketing }),
      });

      // The body was parsed as JSON before the status was checked, so an HTML
      // error page from a proxy surfaced as a parser message.
      const text = await response.text().catch(() => '');
      let payload: { error?: string } = {};
      try {
        payload = text.trim() ? (JSON.parse(text) as { error?: string }) : {};
      } catch {
        payload = {};
      }

      if (response.ok) {
        setStatus({ tone: 'success', message: 'Request received. We will reply by email.' });
        setFields({ name: '', email: '', company: '', service: SERVICES[0], message: '' });
        setConsentMarketing(false);
      } else {
        setStatus({ tone: 'danger', message: payload.error ?? 'The request could not be saved.' });
      }
    } catch {
      setStatus({
        tone: 'danger',
        message: 'We could not reach the server. This is usually a connection problem — please try again.',
      });
    } finally {
      setPending(false);
    }
  }

  function update(key: string, value: string) {
    setFields((current) => ({ ...current, [key]: value }));
  }

  return (
    <section className="lead-band">
      <div className="pg-shell lead-band-inner">
        <div className="lead-band-copy">
          <p className="kicker">Talk to someone</p>
          <h2>{heading}</h2>
          <p>
            The tools above read what you give them. If you want a person to look at the account
            itself — the search terms, the structure, the bidding — send the details and we will
            reply by email.
          </p>
        </div>

        <form className="tool-form lead-form-panel" onSubmit={onSubmit}>
          <FormField label="Name" htmlFor={`lead-name-${sourceTool}`}>
            <input
              id={`lead-name-${sourceTool}`}
              className="form-control"
              required
              autoComplete="name"
              value={fields.name}
              onChange={(event) => update('name', event.target.value)}
            />
          </FormField>

          <FormField label="Email" htmlFor={`lead-email-${sourceTool}`}>
            <input
              id={`lead-email-${sourceTool}`}
              className="form-control"
              type="email"
              required
              autoComplete="email"
              value={fields.email}
              onChange={(event) => update('email', event.target.value)}
            />
          </FormField>

          <FormField label="Company" htmlFor={`lead-company-${sourceTool}`} optional>
            <input
              id={`lead-company-${sourceTool}`}
              className="form-control"
              autoComplete="organization"
              value={fields.company}
              onChange={(event) => update('company', event.target.value)}
            />
          </FormField>

          <FormField label="What do you want help with?" htmlFor={`lead-service-${sourceTool}`}>
            <select
              id={`lead-service-${sourceTool}`}
              className="form-control"
              value={fields.service}
              onChange={(event) => update('service', event.target.value)}
            >
              {SERVICES.map((service) => (
                <option key={service}>{service}</option>
              ))}
            </select>
          </FormField>

          <FormField label="Message" htmlFor={`lead-message-${sourceTool}`} optional>
            <textarea
              id={`lead-message-${sourceTool}`}
              className="form-control"
              value={fields.message}
              onChange={(event) => update('message', event.target.value)}
            />
          </FormField>

          {/*
            Unticked by default, and never pre-ticked: consent that was not given
            deliberately is not consent. Without this the engine records the lead
            with no marketing basis and refuses every marketing sequence, which is
            the correct outcome — this box is what makes promotional email legal.
          */}
          <label className="consent-check">
            <input
              type="checkbox"
              checked={consentMarketing}
              onChange={(event) => setConsentMarketing(event.target.checked)}
            />
            <span>Email me occasional PPC and SEO tips. You can unsubscribe at any time.</span>
          </label>

          <p className="form-field-hint">
            We will reply to your request either way — this box only covers marketing email.
          </p>

          <button className="btn btn-orange" type="submit" disabled={pending}>
            {pending && <span className="spinner" aria-hidden="true" />}
            {pending ? 'Sending…' : 'Request a review'}
          </button>

          {status && (
            <Callout tone={status.tone} role={status.tone === 'danger' ? 'alert' : 'status'}>
              {status.message}
            </Callout>
          )}
        </form>
      </div>
    </section>
  );
}
