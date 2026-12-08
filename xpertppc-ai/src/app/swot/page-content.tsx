'use client';

import { Tool, Out, Stat } from '@/components/tool';

import { useMemo, useState } from 'react';
import { FormField } from '@/components/form-field';
import { towsMatrix } from '@/lib/extra-calculators';

export default function Page() {
  const [fields, setFields] = useState({ strengths: '', weaknesses: '', opportunities: '', threats: '' });
  const rows = useMemo(() => towsMatrix(fields), [fields]);
  const ready = Object.values(fields).every((value) => value.trim());

  return (
    <Tool title="SWOT and TOWS" lede="Enter one point per box. The TOWS rows pair them into four strategies. It arranges what you wrote; it does not research your market.">
      {(['strengths', 'weaknesses', 'opportunities', 'threats'] as const).map((key) => (
        <FormField key={key} label={key[0].toUpperCase() + key.slice(1)} htmlFor={key}>
          <input id={key} className="form-control" value={fields[key]} onChange={(e) => setFields((current) => ({ ...current, [key]: e.target.value }))} />
        </FormField>
      ))}
      <Out label="TOWS strategies">{ready ? rows.map((row) => <Stat key={row.pair} label={row.pair} value={row.strategy} />) : null}</Out>
    </Tool>
  );
}
