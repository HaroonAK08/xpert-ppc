'use client';

import { useState } from 'react';
import { FormField } from '@/components/form-field';
import { Tool, Out, Stat } from '@/components/tool';
import { callToActions } from '@/lib/extra-calculators';

export default function Page() {
  const [offer, setOffer] = useState('');
  const [tone, setTone] = useState('direct');
  const [lines, setLines] = useState<string[] | null>(null);

  return (
    <Tool
      title="CTA generator"
      lede="Six calls to action from your offer and a tone. They are templates, not tested copy, so read each one before you use it."
      onSubmit={() => setLines(callToActions(offer, tone))}
    >
      <FormField label="What you are offering" htmlFor="offer"><input id="offer" className="form-control" value={offer} onChange={(event) => setOffer(event.target.value)} /></FormField>
      <FormField label="Tone" htmlFor="tone">
        <select id="tone" className="form-control" value={tone} onChange={(event) => setTone(event.target.value)}>
          <option value="direct">Direct</option>
          <option value="friendly">Friendly</option>
          <option value="urgent">Urgent</option>
        </select>
      </FormField>
      <button className="btn btn-orange" type="submit">Write six</button>
      <Out label="Calls to action">{lines?.map((line, index) => <Stat key={`${line}-${index}`} label={`CTA ${index + 1}`} value={line} />)}</Out>
    </Tool>
  );
}
