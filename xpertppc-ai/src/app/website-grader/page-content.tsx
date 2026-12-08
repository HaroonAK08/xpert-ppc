'use client';

import { SeoAudit } from '@/components/seo-audit';
import { LeadForm } from '@/components/lead-form';
import { faqData } from '@/data/faqs';
import { FaqAccordion } from '@/components/faq-accordion';

const AREAS = [
  'On-page content',
  'Performance',
  'Usability',
  'Security',
  'Links',
  'Social metadata',
  'AI-search readiness',
];

export default function WebsiteGraderPage() {
  return (
    <>
      <section className="gr-hero">
        <div className="pg-shell">
          <p className="gr-kicker">Website SEO checker</p>
          <h1>Audit a website</h1>
          <p className="gr-sub">
            Enter a public URL. The check runs against the live site, and no score is shown that
            the audit did not produce.
          </p>
          <ul className="hero-points">
            <li>Seven categories</li>
            <li>Every issue says what was found</li>
            <li>Private addresses refused</li>
          </ul>
        </div>
      </section>

      <SeoAudit />

      <section className="pg-shell gr-pad">
        <p className="kicker">Scope</p>
        <h2 className="gr-h2">What the audit covers</h2>
        <div className="gr-metrics">
          {AREAS.map((area) => (
            <span key={area}>{area}</span>
          ))}
        </div>
        <p style={{ maxWidth: '68ch', color: 'var(--text-secondary)' }}>
          Each failing check shows what was found on the page and how to fix it. Localhost,
          private network ranges and link-local addresses are refused — the checker only audits
          public sites.
        </p>
      </section>

      <LeadForm sourceTool="website-seo" heading="Want help fixing what the audit found?" />

      <section className="pg-shell gr-pad">
        <h2 className="gr-h2">Frequently asked questions</h2>
        <div className="gr-faq faq-2col">
          <FaqAccordion items={faqData.website} />
        </div>
      </section>
    </>
  );
}
