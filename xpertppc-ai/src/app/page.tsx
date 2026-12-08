import type { Metadata } from 'next';
import HomePageContent from './home-content';

export const metadata: Metadata = {
  // `absolute` stops the layout template appending the site name twice.
  title: { absolute: 'XpertPPC Marketing Tools — free PPC, SEO and marketing tools' },
};

export default function Page() {
  return <HomePageContent />;
}
