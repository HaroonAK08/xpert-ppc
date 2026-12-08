import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Email ROI calculator',
  description: 'Turn list size, open rate, click rate and conversion rate into monthly and annual revenue.',
  openGraph: { title: 'Email ROI calculator', description: 'Turn list size, open rate, click rate and conversion rate into monthly and annual revenue.' },
};

export default function Page() { return <Content />; }
