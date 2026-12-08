import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Title tag grader',
  description: 'Reads the title from a live page and checks its length and keyword placement.',
  openGraph: { title: 'Title tag grader', description: 'Reads the title from a live page and checks its length and keyword placement.' },
};

export default function Page(){ return <Content />; }
