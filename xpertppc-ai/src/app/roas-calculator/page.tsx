import type { Metadata } from 'next';
import RoasCalculatorPage from './page-content';

export const metadata: Metadata = {
  title: 'ROAS & ROI calculator',
  description: 'Separate revenue per dollar of ad spend from the return left after every marketing cost. They are not the same number.',
  openGraph: { title: 'ROAS & ROI calculator', description: 'Separate revenue per dollar of ad spend from the return left after every marketing cost. They are not the same number.' },
};

export default function Page() {
  return <RoasCalculatorPage />;
}
