import type { Metadata } from 'next';
import UtmBuilderPage from './page-content';

export const metadata: Metadata = {
  title: 'UTM link builder',
  description: 'Add campaign tracking to a URL without losing the parameters the link already has.',
  openGraph: { title: 'UTM link builder', description: 'Add campaign tracking to a URL without losing the parameters the link already has.' },
};

export default function Page() {
  return <UtmBuilderPage />;
}
