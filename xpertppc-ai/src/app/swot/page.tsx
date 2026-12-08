import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'SWOT and TOWS',
  description: 'Pairs your strengths, weaknesses, opportunities and threats into four strategies.',
  openGraph: { title: 'SWOT and TOWS', description: 'Pairs your strengths, weaknesses, opportunities and threats into four strategies.' },
};

export default function Page() { return <Content />; }
