import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Cross-channel frequency',
  description: 'How often one person could see you across every channel you run, before overlap is accounted for.',
  openGraph: { title: 'Cross-channel frequency', description: 'How often one person could see you across every channel you run, before overlap is accounted for.' },
};

export default function Page() { return <Content />; }
