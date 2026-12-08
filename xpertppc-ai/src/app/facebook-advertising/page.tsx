import type { Metadata } from 'next';
import FacebookAdvertisingPageContent from './page-content';

export const metadata: Metadata = {
  title: 'Meta Ads grader',
  description: 'Upload a Meta Ads campaign export and read the totals, the spend distribution and the findings. No ad account is connected.',
  openGraph: { title: 'Meta Ads grader', description: 'Upload a Meta Ads campaign export and read the totals, the spend distribution and the findings. No ad account is connected.' },
};

export default function Page() {
  return <FacebookAdvertisingPageContent />;
}
