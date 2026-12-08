import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Promotion tactic comparison',
  description: 'Rank marketing tactics by the revenue you expect back per dollar spent and per hour worked.',
  openGraph: { title: 'Promotion tactic comparison', description: 'Rank marketing tactics by the revenue you expect back per dollar spent and per hour worked.' },
};

export default function Page() { return <Content />; }
