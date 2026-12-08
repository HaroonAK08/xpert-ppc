'use client';

import { Tool, Out, Stat } from '@/components/tool';

import { useMemo, useState } from 'react';
import { FormField } from '@/components/form-field';
import { rankTactics, type Tactic } from '@/lib/extra-calculators';

const EMPTY: Tactic = { name: '', budget: 0, hours: 0, expectedRevenue: 0 };

export default function Page() {
  const [rows, setRows] = useState<Tactic[]>([{ ...EMPTY }, { ...EMPTY }]);
  const ranked = useMemo(() => rankTactics(rows.filter((row) => row.name.trim() && row.expectedRevenue > 0)), [rows]);

  function update(index: number, key: keyof Tactic, value: string) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, [key]: key === 'name' ? value : Number(value) } : row)));
  }

  return (
    <Tool title="Promotion tactic comparison" lede="Rank tactics by the revenue you expect back per dollar spent. The revenue is your estimate, so the ranking is only as good as those numbers.">
      {rows.map((row, index) => (
        /* Was `.calc-layout` — a form-column/results-column grid — so four
           fields in a row rendered as two columns for no reason. */
        <div key={index} className="tactic-row">
          <FormField label="Tactic" htmlFor={`name-${index}`}><input id={`name-${index}`} className="form-control" value={row.name} onChange={(e) => update(index, 'name', e.target.value)} /></FormField>
          <FormField label="Budget" htmlFor={`budget-${index}`}><input id={`budget-${index}`} className="form-control" type="number" min="0" value={row.budget || ''} onChange={(e) => update(index, 'budget', e.target.value)} /></FormField>
          <FormField label="Hours" htmlFor={`hours-${index}`}><input id={`hours-${index}`} className="form-control" type="number" min="0" value={row.hours || ''} onChange={(e) => update(index, 'hours', e.target.value)} /></FormField>
          <FormField label="Expected revenue" htmlFor={`revenue-${index}`}><input id={`revenue-${index}`} className="form-control" type="number" min="0" value={row.expectedRevenue || ''} onChange={(e) => update(index, 'expectedRevenue', e.target.value)} /></FormField>
        </div>
      ))}
      <button className="btn btn-outline" type="button" onClick={() => setRows((current) => [...current, { ...EMPTY }])}>Add a tactic</button>
      <Out>
        {ranked.map((tactic, index) => <Stat key={tactic.name} label={`${index + 1}. ${tactic.name}`} value={tactic.roas === null ? '—' : `${tactic.roas.toFixed(2)}x back per $1`} />)}
      </Out>
    </Tool>
  );
}
