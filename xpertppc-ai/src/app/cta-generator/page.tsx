import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'CTA generator',
  description: 'Six calls to action from your offer and a tone. Templates to start from, not tested copy.',
  openGraph: { title: 'CTA generator', description: 'Six calls to action from your offer and a tone. Templates to start from, not tested copy.' },
};

export default function Page() {
  return <Content />;
}
