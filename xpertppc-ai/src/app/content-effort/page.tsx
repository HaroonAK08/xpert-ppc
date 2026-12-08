import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Content effort scorecard',
  description: 'Counts the headings, images, author, date and sources on a live page. It does not predict how the page will rank.',
  openGraph: { title: 'Content effort scorecard', description: 'Counts the headings, images, author, date and sources on a live page. It does not predict how the page will rank.' },
};

export default function Page(){ return <Content />; }
