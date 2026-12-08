import type { Metadata } from 'next';
import ReportPage from './page-content';

export const metadata: Metadata = {
  title: 'Saved report',
  description: 'A saved analysis, kept for 30 days.',
  // A shared report link belongs to whoever has it, not to search.
  robots: { index: false, follow: false },
};

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ReportPage id={id} />;
}
