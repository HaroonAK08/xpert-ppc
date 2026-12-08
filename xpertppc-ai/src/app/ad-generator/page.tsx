import type { Metadata } from 'next';
import AdGeneratorPage from './page-content';

export const metadata: Metadata = {
  title: 'Ad copy generator',
  description: 'Draft platform-specific ad copy and check every line against that platform\u2019s character limit before it runs.',
  openGraph: { title: 'Ad copy generator', description: 'Draft platform-specific ad copy and check every line against that platform\u2019s character limit before it runs.' },
};

export default function Page() {
  return <AdGeneratorPage />;
}
