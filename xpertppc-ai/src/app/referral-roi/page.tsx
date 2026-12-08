import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Referral ROI calculator',
  description: 'New customers, cost per acquisition and value created by a referral programme.',
  openGraph: { title: 'Referral ROI calculator', description: 'New customers, cost per acquisition and value created by a referral programme.' },
};

export default function Page() { return <Content />; }
