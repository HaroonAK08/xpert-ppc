'use client';

import { Tool, Out, Stat } from '@/components/tool';

import { useMemo, useState } from 'react';
import { FormField } from '@/components/form-field';
import { frequencyCap } from '@/lib/extra-calculators';

export default function Page() {
  const [channels, setChannels] = useState('3');
  const [times, setTimes] = useState('2');
  const result = useMemo(() => frequencyCap({ channels: Number(channels) || 0, timesPerWeek: Number(times) || 0 }), [channels, times]);

  return (
    <Tool title="Cross-channel frequency" lede="How often one person could see you if every channel reaches the same audience. Overlap between channels makes the real number lower.">
      <FormField label="Channels" htmlFor="channels"><input id="channels" className="form-control" type="number" min="1" value={channels} onChange={(e) => setChannels(e.target.value)} /></FormField>
      <FormField label="Times per week, per channel" htmlFor="times"><input id="times" className="form-control" type="number" min="0" value={times} onChange={(e) => setTimes(e.target.value)} /></FormField>
      <Out>
        <Stat label="Exposures per week" value={result.perWeek.toFixed(0)} />
        <Stat label="Exposures per month" value={result.perMonth.toFixed(0)} />
      </Out>
    </Tool>
  );
}
