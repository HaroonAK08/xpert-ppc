'use client';

import { Tool, Out, Stat } from '@/components/tool';

import { useMemo, useState } from 'react';
import { FormField } from '@/components/form-field';
import { followerGrowth } from '@/lib/extra-calculators';

export default function Page() {
  const [followers, setFollowers] = useState('1000');
  const [posts, setPosts] = useState('3');
  const [gain, setGain] = useState('0.5');
  const points = useMemo(() => followerGrowth({ followers: Number(followers), postsPerWeek: Number(posts), growthPerPost: Number(gain), months: 12 }), [followers, posts, gain]);

  return (
    <Tool title="Follower growth estimate" lede="Projects a follower count from a growth rate you supply. It is the maths of that rate, not a prediction of what a platform will do.">
      <FormField label="Followers now" htmlFor="followers"><input id="followers" className="form-control" type="number" min="0" value={followers} onChange={(e) => setFollowers(e.target.value)} /></FormField>
      <FormField label="Posts per week" htmlFor="posts"><input id="posts" className="form-control" type="number" min="0" value={posts} onChange={(e) => setPosts(e.target.value)} /></FormField>
      <FormField label="Growth per post (%)" htmlFor="gain" hint="The percentage you expect each post to add. Try 0.5 to start."><input id="gain" className="form-control" type="number" min="0" step="0.1" value={gain} onChange={(e) => setGain(e.target.value)} /></FormField>
      <Out>
        {points.filter((_, i) => i % 3 === 2 || i === 11).map((point) => <Stat key={point.month} label={`Month ${point.month}`} value={point.followers.toLocaleString()} />)}
      </Out>
    </Tool>
  );
}
