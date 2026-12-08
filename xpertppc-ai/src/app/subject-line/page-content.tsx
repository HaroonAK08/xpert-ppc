'use client';

import { Tool, Out, Stat } from '@/components/tool';

import { useMemo, useState } from 'react';
import { FormField } from '@/components/form-field';
import { testSubject } from '@/lib/extra-calculators';

export default function Page() {
  const [line, setLine] = useState('');
  const result = useMemo(() => testSubject(line), [line]);

  return (
    <Tool title="Email subject line check" lede="Scores length and a short list of words that spam filters weigh against you. It cannot see your list or predict the open rate.">
      <FormField label="Subject line" htmlFor="line"><input id="line" className="form-control" value={line} onChange={(e) => setLine(e.target.value)} /></FormField>
      <Out>
        <Stat label="Score" value={`${result.score}/100`} />
        <Stat label="Length" value={`${result.length} characters`} />
        <p>{result.lengthNote}</p>
        <p>{result.spamHits.length ? `Words to reconsider: ${result.spamHits.join(', ')}.` : 'No common spam-trigger words found.'}</p>
      </Out>
    </Tool>
  );
}
