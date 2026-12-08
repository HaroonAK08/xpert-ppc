import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LoginContent } from '@/components/generated/LoginContent';
import { PrivacyContent } from '@/components/generated/PrivacyContent';
import { SampleReportContent } from '@/components/generated/SampleReportContent';
import { SignupContent } from '@/components/generated/SignupContent';
import { TermsContent } from '@/components/generated/TermsContent';

const pages = {
  login: { title: 'Log in — XPERTPPC AI', description: 'Log in to XPERTPPC AI.', Component: LoginContent },
  signup: { title: 'Sign up — XPERTPPC AI', description: 'Create your XPERTPPC AI account and start a free Google Ads audit.', Component: SignupContent },
  'sample-report': { title: 'Sample Google Ads Audit Report — XPERTPPC AI', description: 'See an example XPERTPPC AI Google Ads audit.', Component: SampleReportContent },
  privacy: { title: 'Privacy Policy — XPERTPPC AI', description: 'How XPERTPPC AI collects, uses and protects your data.', Component: PrivacyContent },
  terms: { title: 'Terms of Service — XPERTPPC AI', description: 'Terms of service for XPERTPPC AI.', Component: TermsContent }
} as const;

export function generateStaticParams() {
  return Object.keys(pages).map((page) => ({ page }));
}

export async function generateMetadata({ params }: { params: Promise<{ page: string }> }): Promise<Metadata> {
  const { page } = await params;
  if (!(page in pages)) return {};
  const selected = pages[page as keyof typeof pages];
  return { title: selected.title, description: selected.description };
}

export default async function ContentPage({ params }: { params: Promise<{ page: string }> }) {
  const { page } = await params;
  if (!(page in pages)) notFound();
  const selected = pages[page as keyof typeof pages];
  const Page = selected.Component;
  return <Page />;
}
