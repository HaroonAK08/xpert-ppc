'use client';

import { useState } from 'react';
import { FormField } from '@/components/form-field';
import { Tool, Out, Stat } from '@/components/tool';
import { pickPlatforms } from '@/lib/extra-calculators';

export default function Page() {
  const [goal, setGoal] = useState('leads');
  const [audience, setAudience] = useState('consumers');
  const [content, setContent] = useState('photo');
  const [picks, setPicks] = useState<ReturnType<typeof pickPlatforms> | null>(null);

  return (
    <Tool
      title="Social platform picker"
      lede="Picks a starting platform from your goal, audience, and content. A rule of thumb, not a measurement of where your buyers are."
      onSubmit={() => setPicks(pickPlatforms(goal, audience, content))}
    >
      <FormField label="Goal" htmlFor="goal"><select id="goal" className="form-control" value={goal} onChange={(e) => setGoal(e.target.value)}><option value="leads">Leads</option><option value="sales">Sales</option><option value="awareness">Awareness</option></select></FormField>
      <FormField label="Audience" htmlFor="audience"><select id="audience" className="form-control" value={audience} onChange={(e) => setAudience(e.target.value)}><option value="consumers">Consumers</option><option value="businesses">Businesses</option><option value="young">Under 30</option></select></FormField>
      <FormField label="Content you can make" htmlFor="content"><select id="content" className="form-control" value={content} onChange={(e) => setContent(e.target.value)}><option value="photo">Photos</option><option value="video">Short video</option><option value="writing">Writing</option></select></FormField>
      <button className="btn btn-orange" type="submit">Show platforms</button>
      <Out label="Where to start">{picks?.map((pick) => <Stat key={pick.name} label={pick.name} value={pick.reason} />)}</Out>
    </Tool>
  );
}
