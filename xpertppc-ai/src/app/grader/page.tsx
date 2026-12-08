import type { Metadata } from 'next';
import GraderPageContent from './page-content';

export const metadata: Metadata = {
  title: 'Google Ads grader',
  description: 'Upload a Google Ads campaign export and see where spend, clicks and conversions are going. Nothing is graded that the file does not contain.',
  openGraph: { title: 'Google Ads grader', description: 'Upload a Google Ads campaign export and see where spend, clicks and conversions are going. Nothing is graded that the file does not contain.' },
};

export default function Page() {
  return <GraderPageContent />;
}
