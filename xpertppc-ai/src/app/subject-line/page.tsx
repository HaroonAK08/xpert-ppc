import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Email subject line check',
  description: 'Checks length and common spam-trigger words. It cannot see your list or predict an open rate.',
  openGraph: { title: 'Email subject line check', description: 'Checks length and common spam-trigger words. It cannot see your list or predict an open rate.' },
};

export default function Page() { return <Content />; }
