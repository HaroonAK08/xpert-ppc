import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Local business schema',
  description: 'Turns your business details into JSON-LD you can paste into the head of your site.',
  openGraph: { title: 'Local business schema', description: 'Turns your business details into JSON-LD you can paste into the head of your site.' },
};

export default function Page(){ return <Content />; }
