import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Local citation coverage',
  description: 'The share of the directories you checked where your business already has a listing.',
  openGraph: { title: 'Local citation coverage', description: 'The share of the directories you checked where your business already has a listing.' },
};

export default function Page() { return <Content />; }
