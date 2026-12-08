import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Google Ads viability',
  description: 'The most a click can cost before the margin on a closed job is gone, worked out from your own numbers.',
  openGraph: { title: 'Google Ads viability', description: 'The most a click can cost before the margin on a closed job is gone, worked out from your own numbers.' },
};

export default function Page(){ return <Content />; }
