'use client';

import { useMemo, useState } from 'react';
import { FormField } from '@/components/form-field';
import { roasMetrics, type RoasInput } from '@/lib/calculations';

type Fields = Record<keyof RoasInput, string>;

const EMPTY: Fields = { adSpend: '', revenue: '', conversions: '', averageOrderValue: '', extraCosts: '' };

const FIELDS: { key: keyof RoasInput; label: string; hint: string }[] = [
  { key: 'adSpend', label: 'Advertising spend', hint: 'What you paid the ad platform.' },
  { key: 'revenue', label: 'Revenue generated', hint: 'Sales attributed to the ads. This is revenue, not profit.' },
  { key: 'conversions', label: 'Conversions', hint: 'Purchases, leads, or signups the ads produced.' },
  { key: 'averageOrderValue', label: 'Average order value', hint: 'Optional. Used only to estimate revenue when you leave revenue blank.' },
  { key: 'extraCosts', label: 'Other marketing costs', hint: 'Optional. Agency fees, tools, creative. Counted in ROI, not in ROAS.' },
];

function numberOrNull(value: string): number | null {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function money(value: number | null): string {
  if (value === null) return '—';
  return value.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export default function RoasCalculatorPage() {
  const [fields, setFields] = useState<Fields>(EMPTY);

  const result = useMemo(() => {
    const adSpend = numberOrNull(fields.adSpend);
    const conversions = numberOrNull(fields.conversions);
    const averageOrderValue = numberOrNull(fields.averageOrderValue);
    let revenue = numberOrNull(fields.revenue);
    const extraCosts = numberOrNull(fields.extraCosts) ?? 0;

    if (revenue === null && conversions !== null && averageOrderValue !== null) {
      revenue = conversions * averageOrderValue;
    }

    if (adSpend === null || revenue === null) return null;
    if ([adSpend, revenue, conversions ?? 0, extraCosts].some((n) => n < 0)) return null;

    return roasMetrics({ adSpend, revenue, conversions: conversions ?? 0, averageOrderValue, extraCosts });
  }, [fields]);

  function update(key: keyof RoasInput, value: string) {
    setFields((current) => ({ ...current, [key]: value }));
  }

  return (
    <>
      <section className="pg-hero">
        <div className="pg-shell">
          <p className="kicker">Calculator</p>
          <h1>ROAS &amp; ROI calculator</h1>
          <p className="pg-lede">
            ROAS is revenue divided by ad spend. ROI counts every cost and tells you whether the campaign made money. They are not the same number.
          </p>
        </div>
      </section>

      <section className="pg-shell">
        <div className="workspace">
          <div className="workspace-panel">
            <p className="panel-eyebrow">Your numbers</p>
            <form className="calc-form" onSubmit={(event) => event.preventDefault()}>
              {FIELDS.map((field) => (
                <FormField key={field.key} label={field.label} htmlFor={`roas-${field.key}`} hint={field.hint}>
                  <input
                    className="form-control"
                    id={`roas-${field.key}`}
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    value={fields[field.key]}
                    onChange={(event) => update(field.key, event.target.value)}
                  />
                </FormField>
              ))}
              <div className="calc-actions">
                <button className="btn btn-outline" type="button" onClick={() => setFields(EMPTY)}>
                  Reset
                </button>
              </div>
            </form>
          </div>

          <div className="workspace-output">
            {result ? (
              <div className="results-field">
                <p className="results-label">Results</p>
                <div className="calc-results" aria-live="polite">
                  <Result label="ROAS" value={result.roas === null ? '—' : `${result.roas.toFixed(2)}x`} note="Revenue per $1 of ad spend. Not profit." />
                  <Result label="ROI" value={result.roiPercent === null ? '—' : `${result.roiPercent.toFixed(1)}%`} note="After ad spend and other marketing costs." />
                  <Result label="Profit" value={money(result.profit)} note="Revenue minus total marketing cost." />
                  <Result label="Cost per conversion" value={money(result.costPerConversion)} note="Ad spend divided by conversions." />
                  <Result label="Revenue per conversion" value={money(result.revenuePerConversion)} note="Revenue divided by conversions." />
                  <Result label="Total investment" value={money(result.totalInvestment)} note="Ad spend plus other marketing costs." />
                </div>
                <p className="form-field-hint" style={{ marginTop: 16 }}>
                  ROAS is revenue per dollar of ad spend. ROI is what is left after every
                  marketing cost you entered. They answer different questions.
                </p>
              </div>
            ) : (
              <p className="empty-state">Enter spend and revenue. The results update as you type.</p>
            )}
          </div>
        </div>
      </section>
    </>
  );
}

function Result({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="calc-card">
      <p className="calc-label">{label}</p>
      <p className="calc-value">{value}</p>
      <p className="calc-note">{note}</p>
    </div>
  );
}
