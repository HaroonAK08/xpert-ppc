'use client';

import { ReportUpload } from '@/components/report-upload';
import { LeadForm } from '@/components/lead-form';
import { faqData } from '@/data/faqs';
import { FaqAccordion } from '@/components/faq-accordion';

const STEPS: [string, string][] = [
  ['Export the report', 'In Google Ads, open Campaigns, choose the date range, and download the table as a CSV.'],
  ['Upload it here', 'The grader reads the columns in the file. It never signs in to the account.'],
  ['Read the findings', "Spend without conversions, campaigns taking most of the budget, and click-through rates far below the account's own average."],
];

export default function GraderPage() {
  return (
    <>
      {/* Was an <h2> carrying an h1-sized class, so the page had no h1 at all. */}
      <section className="gr-hero">
        <div className="pg-shell">
          <p className="gr-kicker">Google Ads grader</p>
          <h1>Grade a Google Ads report</h1>
          <p className="gr-sub">
            Export your campaigns to CSV and upload the file. Nothing is graded that the file does
            not contain, and no metric is estimated to fill a gap.
          </p>
          <ul className="hero-points">
            <li>No account connected</li>
            <li>Processed in memory, not stored</li>
            <li>Report kept for 30 days</li>
          </ul>
        </div>
      </section>

      <ReportUpload
        platform="google-ads"
        intro="Include Campaign, Impressions, Clicks, Cost, and Conversions. Conversion value is used for ROAS when the column is there."
      />

      <section className="pg-shell gr-pad">
        <p className="kicker">How it works</p>
        <h2 className="gr-h2">Three steps, about a minute</h2>
        <div className="gr-steps">
          {STEPS.map(([title, text], index) => (
            <div key={title}>
              <b>{index + 1}</b>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <LeadForm sourceTool="google-ads" heading="Want someone to review these campaigns?" />

      <section className="pg-shell gr-pad">
        <h2 className="gr-h2">Frequently asked questions</h2>
        <div className="gr-faq">
          <FaqAccordion items={faqData.grader} defaultOpen />
        </div>
      </section>
    </>
  );
}
