import type { Metadata } from 'next';
import ToolsPageContent from './page-content';

export const metadata: Metadata = {
  title: 'Free marketing tools',
  description: 'Twenty four free PPC, SEO and marketing tools. Each one works from what you give it and says what it cannot know.',
  openGraph: { title: 'Free marketing tools', description: 'Twenty four free PPC, SEO and marketing tools. Each one works from what you give it and says what it cannot know.' },
};

export default function Page() {
  return <ToolsPageContent />;
}
