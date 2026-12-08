import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Follower growth estimate',
  description: 'Projects a follower count from a posting rate and a growth rate you supply. It is the maths, not a forecast.',
  openGraph: { title: 'Follower growth estimate', description: 'Projects a follower count from a posting rate and a growth rate you supply. It is the maths, not a forecast.' },
};

export default function Page() { return <Content />; }
