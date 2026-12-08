import type { Metadata } from 'next';
import WebsiteGraderPageContent from './page-content';

export const metadata: Metadata = {
  title: 'Website SEO checker',
  description: 'Audit a live page across content, performance, usability, security, links, social metadata and AI-search readiness, with a fix for each issue.',
  openGraph: { title: 'Website SEO checker', description: 'Audit a live page across content, performance, usability, security, links, social metadata and AI-search readiness, with a fix for each issue.' },
};

export default function Page() {
  return <WebsiteGraderPageContent />;
}
