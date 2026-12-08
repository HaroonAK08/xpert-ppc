import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Social platform picker',
  description: 'A starting platform from your goal, audience and the content you can make.',
  openGraph: { title: 'Social platform picker', description: 'A starting platform from your goal, audience and the content you can make.' },
};

export default function Page() { return <Content />; }
