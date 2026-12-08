'use client';

import { useState } from 'react';
import { FormField } from '@/components/form-field';
import { Tool, Out, Stat } from '@/components/tool';
import { postingCadence } from '@/lib/extra-calculators';

export default function Page() {
  const [posts, setPosts] = useState('3');
  const [content, setContent] = useState('A product or offer post.');
  const [plan, setPlan] = useState<ReturnType<typeof postingCadence> | null>(null);

  return (
    <Tool
      title="Posting cadence"
      lede="Spreads the number of posts you can sustain across the week. Consistency matters more than the specific days."
      onSubmit={() => setPlan(postingCadence(Number(posts), content))}
    >
      <FormField label="Posts you can publish per week" htmlFor="posts"><input id="posts" className="form-control" type="number" min="1" max="7" value={posts} onChange={(e) => setPosts(e.target.value)} /></FormField>
      <FormField label="Your main content" htmlFor="content"><input id="content" className="form-control" value={content} onChange={(e) => setContent(e.target.value)} /></FormField>
      <button className="btn btn-orange" type="submit">Build the week</button>
      <Out label="Your week">{plan?.map((slot) => <Stat key={slot.day} label={slot.day} value={slot.post} />)}</Out>
    </Tool>
  );
}
