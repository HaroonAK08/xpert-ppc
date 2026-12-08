import type { Metadata } from 'next';
import { HomeContent } from '@/components/generated/HomeContent';

export const metadata: Metadata = {
  title: 'XPERTPPC AI — Free Google Ads Audit & MCC Health Dashboard',
  description: 'Find the wasted spend in your Google Ads account. Free read-only audit: 0–100 score, wasted-spend estimate and a prioritised fix list. MCC supported.'
};

export default function HomePage() {
  return <HomeContent />;
}
