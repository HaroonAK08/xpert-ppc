import type { Metadata } from 'next';
import KeywordsPageContent from './page-content';

export const metadata: Metadata = {
  title: 'Keyword tool',
  description: 'Turn one seed keyword into the related searches and questions people actually type. Every row is labelled with its source.',
  openGraph: { title: 'Keyword tool', description: 'Turn one seed keyword into the related searches and questions people actually type. Every row is labelled with its source.' },
};

export default function Page() {
  return <KeywordsPageContent />;
}
