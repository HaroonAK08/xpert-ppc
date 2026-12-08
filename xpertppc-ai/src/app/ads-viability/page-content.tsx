'use client';

import { useMemo, useState } from 'react';
import { FormField } from '@/components/form-field';
import { Tool, Out, Stat } from '@/components/tool';
import { maxCostPerClick } from '@/lib/page-tools';

export default function Page() {
  const [jobValue, setJobValue] = useState('');
  const [closeRate, setCloseRate] = useState('');
  const [margin, setMargin] = useState('');
  const max = useMemo(() => maxCostPerClick({ jobValue: +jobValue, closeRate: +closeRate, grossMargin: +margin }), [jobValue, closeRate, margin]);

  return (
    <Tool title="Google Ads viability" lede="The most you can pay for a click and still keep a margin. It uses your numbers, not industry averages, because those are not published for free.">
      <FormField label="Average value of a closed job" htmlFor="value"><input id="value" className="form-control" type="number" min="0" value={jobValue} onChange={(e) => setJobValue(e.target.value)} /></FormField>
      <FormField label="Leads that become customers (%)" htmlFor="close"><input id="close" className="form-control" type="number" min="0" value={closeRate} onChange={(e) => setCloseRate(e.target.value)} /></FormField>
      <FormField label="Gross margin (%)" htmlFor="margin" hint="What share of the job value is left after delivering it."><input id="margin" className="form-control" type="number" min="0" value={margin} onChange={(e) => setMargin(e.target.value)} /></FormField>
      <Out><Stat label="Maximum cost per click" value={max === null ? '—' : `$${max.toFixed(2)}`} /></Out>
    </Tool>
  );
}
