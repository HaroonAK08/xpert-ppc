import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Topic coverage',
  description: 'Shows which related searches a page never mentions, compared against the searches people make for your keyword.',
  openGraph: { title: 'Topic coverage', description: 'Shows which related searches a page never mentions, compared against the searches people make for your keyword.' },
};

export default function Page(){ return <Content />; }
