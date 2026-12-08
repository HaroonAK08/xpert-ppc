import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Posting cadence planner',
  description: 'Spreads the number of posts you can sustain across the week.',
  openGraph: { title: 'Posting cadence planner', description: 'Spreads the number of posts you can sustain across the week.' },
};

export default function Page() { return <Content />; }
