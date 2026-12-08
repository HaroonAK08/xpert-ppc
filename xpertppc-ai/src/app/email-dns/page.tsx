import type { Metadata } from 'next';
import Content from './page-content';

export const metadata: Metadata = {
  title: 'Email DNS check',
  description: 'Looks up SPF, DKIM and DMARC for a domain. It cannot tell you whether a mailbox provider will junk the mail.',
  openGraph: { title: 'Email DNS check', description: 'Looks up SPF, DKIM and DMARC for a domain. It cannot tell you whether a mailbox provider will junk the mail.' },
};

export default function Page(){ return <Content />; }
