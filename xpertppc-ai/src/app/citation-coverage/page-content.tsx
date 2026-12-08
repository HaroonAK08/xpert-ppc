'use client';

import { Tool, Out, Stat } from '@/components/tool';

import { useMemo, useState } from 'react';
import { FormField } from '@/components/form-field';
import { citationCoverage } from '@/lib/extra-calculators';

export default function Page() {
  const [listed, setListed] = useState('');
  const [total, setTotal] = useState('');
  const result = useMemo(() => citationCoverage({ listed: Number(listed), total: Number(total) }), [listed, total]);

  return (
    <Tool title="Local citation coverage" lede="Coverage is the share of the directories you checked where your business already has a listing.">
      <FormField label="Directories where you are listed" htmlFor="listed"><input id="listed" className="form-control" type="number" min="0" value={listed} onChange={(e) => setListed(e.target.value)} /></FormField>
      <FormField label="Directories you checked" htmlFor="total"><input id="total" className="form-control" type="number" min="1" value={total} onChange={(e) => setTotal(e.target.value)} /></FormField>
      <Out>
        <Stat label="Coverage" value={result.coverage === null ? '—' : `${result.coverage.toFixed(0)}%`} />
        <Stat label="Listings still missing" value={String(result.missing)} />
      </Out>
    </Tool>
  );
}
