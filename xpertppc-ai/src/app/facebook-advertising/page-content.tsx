'use client';

import { ReportUpload } from '@/components/report-upload';
import { LeadForm } from '@/components/lead-form';
import { faqData } from '@/data/faqs';
import { FaqAccordion } from '@/components/faq-accordion';

const COVERS: [string, string][] = [
  ['Campaign totals', 'Impressions, clicks, spend, conversions, click-through rate, cost per click, cost per result, and return on ad spend.'],
  ['Where the budget goes', "Campaigns spending with no recorded conversions, and campaigns using most of the account's spend."],
  ["Only what's in the file", 'A column the export left out is reported as missing. It is not filled in with an estimate.'],
];

export default function FacebookAdvertisingPage() {
  return (
    <>
      {/* The heading was an <h2> with an inline 42px/#fff override; the page
          had no h1 and the size was unreachable from any stylesheet. */}
      <section className="gr-hero">
        <div className="pg-shell">
          <p className="gr-kicker">Meta Ads grader</p>
          <h1>Grade a Meta Ads report</h1>
          <p className="gr-sub">
            Export your campaigns to CSV and upload the file. No ad account is connected, and
            reach or frequency is graded only when those columns are in the export.
          </p>
          <ul className="hero-points">
            <li>No account connected</li>
            <li>Processed in memory, not stored</li>
            <li>Report kept for 30 days</li>
          </ul>
        </div>
      </section>

      <ReportUpload
        platform="meta-ads"
        intro="In Ads Manager, open Campaigns and export the table as a CSV. Include Campaign name, Impressions, Clicks, and Amount spent. Reach and frequency are graded only when those columns are in the file."
      />

      <section className="pg-shell gr-pad">
        <p className="kicker">Scope</p>
        <h2 className="gr-h2">What the report covers</h2>
        <div className="gr-steps">
          {COVERS.map(([title, text], index) => (
            <div key={title}>
              <b>{index + 1}</b>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <LeadForm sourceTool="meta-ads" heading="Want someone to review these campaigns?" />

      <section className="pg-shell gr-pad">
        <h2 className="gr-h2">Frequently asked questions</h2>
        <div className="gr-faq faq-2col">
          <FaqAccordion items={faqData.facebook} />
        </div>
      </section>
    </>
  );
}
