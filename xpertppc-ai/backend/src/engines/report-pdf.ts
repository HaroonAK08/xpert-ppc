import PDFDocument from 'pdfkit';
import { METRIC_LABELS, type MetricKey } from '../config';
import type { AuditReport } from './audit-report';

/**
 * The downloadable report.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT CHANGED AND WHY
 * ──────────────────────────────────────────────────────────────────────────
 * This used to render `analysis.findings` — the output of a second, cruder
 * rules engine that ran alongside the real one. The PDF and the screen could
 * therefore list different problems for the same file, and the PDF carried
 * none of the detection layer's evidence or limitations. It also stated no
 * market, no industry, no currency and no reporting period, so the artefact
 * most likely to be forwarded to a client was the least qualified version of
 * the report.
 *
 * It now renders the same audit the screen does, including the parts that say
 * what is NOT known. Those are not an appendix; they are what makes the rest
 * of the document safe to act on.
 */

function num(value: number | null, digits = 2): string {
  if (value === null) return 'not available';
  return value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

/**
 * Money with its unit. "Cost: 3,902.45" on a PKR account is an amount of
 * nothing in particular; the currency is on the report's context and simply
 * was not reaching the figures.
 */
/**
 * Replaces characters pdfkit's built-in fonts cannot draw.
 *
 * The worked example reads "... = 69.4545 → 69" everywhere else, which is
 * right for JSON and for the browser. Helvetica has no glyph for an arrow or
 * a multiplication sign, and pdfkit emits mojibake rather than failing, so the
 * one surface that cannot render them gets plain ASCII instead of the source
 * string being degraded for everybody.
 */
function pdfSafe(text: string): string {
  return text.replace(/→/g, '->').replace(/×/g, 'x').replace(/·/g, '-').replace(/—/g, '-');
}

function money(value: number | null, currency: string | null, digits = 2): string {
  const formatted = num(value, digits);
  if (formatted === 'not available' || !currency) return formatted;
  return `${currency} ${formatted}`;
}

function heading(doc: PDFKit.PDFDocument, text: string): void {
  doc.moveDown(0.9).fontSize(13).fillColor('#101828').text(text).fillColor('#000000').fontSize(10);
}

export function renderReport(audit: AuditReport): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const { context, analysis, grade, reportingPeriod } = audit;
    const currency = context.currency;

    doc.fontSize(18).text('XpertPPC campaign report');

    // The configuration goes at the top, before any number. A figure read
    // without knowing the market, industry and currency it was computed under
    // invites the reader to supply their own assumptions.
    doc.moveDown(0.4).fontSize(9).fillColor('#475467');
    doc.text(`Platform: ${context.platformLabel ?? context.platform}`);
    doc.text(`Market: ${context.marketLabel ?? context.market}`);
    doc.text(
      `Industry: ${context.industryLabel ?? context.industry ?? 'not specified'}` +
        (context.subcategoryLabel ? ` — ${context.subcategoryLabel}` : ''),
    );
    doc.text(`Currency: ${currency ?? 'not stated — figures are shown exactly as the file reports them'}`);
    doc.text(`Reporting period: ${reportingPeriod.label ?? 'not stated by the file or the upload'}`);
    doc.text(`Benchmark dataset: ${audit.datasetVersion} · generated ${new Date(audit.generatedAt).toUTCString()}`);
    // Stamped so this document can be reproduced, or shown to differ from
    // another run for a stated reason rather than an unexplained one.
    doc.text(
      `Engine ${audit.stamp.engineVersion} · rules ${audit.stamp.ruleRegistryVersion} · ` +
        `config ${audit.stamp.configVersion} · source ${audit.stamp.sourceAdapter} · ` +
        `input ${audit.stamp.inputFingerprint.slice(0, 12)}`,
    );
    doc.fillColor('#000000');

    heading(doc, 'Account totals');
    const summary = analysis.summary;
    doc.text(`Campaigns: ${summary.campaigns}`);
    doc.text(`Impressions: ${num(summary.impressions, 0)}    Clicks: ${num(summary.clicks, 0)}`);
    doc.text(`Cost: ${money(summary.cost, currency)}    Conversions: ${num(summary.conversions, 0)}`);
    doc.text(`Conversion value: ${money(summary.conversionValue, currency)}`);
    doc.text(`CTR: ${num(summary.ctr)}%    Avg. CPC: ${money(summary.averageCpc, currency)}`);
    doc.text(
      `Conversion rate: ${num(summary.conversionRate)}%    ` +
        `Cost per conversion: ${money(summary.cpa, currency)}    ROAS: ${num(summary.roas)}x`,
    );
    doc.moveDown(0.3).fontSize(8).fillColor('#475467');
    doc.text('Account rates are computed from account totals — clicks over impressions — not by averaging the campaign rates below.');
    doc.fillColor('#000000').fontSize(10);

    heading(doc, 'Campaigns');
    for (const campaign of analysis.campaigns) {
      doc.moveDown(0.3).text(
        `${campaign.name} — cost ${money(campaign.cost, currency)}, clicks ${num(campaign.clicks, 0)}, ` +
          `CTR ${num(campaign.ctr)}%, conversions ${num(campaign.conversions, 0)}, ` +
          `value ${money(campaign.conversionValue, currency)}, ROAS ${num(campaign.roas)}x`,
      );
    }

    heading(doc, 'CSV Performance Grade');
    if (grade.score === null) {
      doc.text('No overall grade.');
    } else {
      doc.text(`${grade.letter} — ${grade.score}/100`);
      doc.text(`Partial assessment: ${Math.round(grade.coverage * 100)}% of the grade could be scored from this file.`);
    }
    doc.moveDown(0.3).text(grade.scopeNote);
    doc.moveDown(0.4);
    for (const category of grade.categories) {
      const score = category.score === null ? 'not scored' : `${category.score}/100`;
      doc.text(`• ${category.category}: ${score} — ${category.rationale}`);
    }

    // The arithmetic, so the reader can reproduce the number rather than
    // trust it.
    const breakdown = grade.breakdown;
    if (breakdown) {
      doc.moveDown(0.4).fontSize(9).fillColor('#475467');
      doc.text('How this score was reached');
      for (const entry of breakdown.contributions) {
        doc.text(
          entry.scored
            ? `    ${entry.category}: ${entry.score} x weight ${entry.weight} / ${breakdown.denominator}` +
                ` = ${(entry.contribution ?? 0).toFixed(2)} points`
            : `    ${entry.category}: not scored — weight ${entry.weight} removed from the divisor`,
        );
      }
      doc.text(`    ${pdfSafe(breakdown.workedExample)}`);
      doc.fillColor('#000000').fontSize(10);
    }

    heading(doc, 'Findings');
    if (audit.findings.length === 0) {
      doc.text('No issues were found in the columns this file contains.');
    }
    for (const finding of audit.findings) {
      doc.moveDown(0.5).fontSize(10).text(`[${finding.severity}] ${finding.title}`);
      doc.fontSize(9).text(finding.explanation);
      for (const item of finding.evidence) doc.text(`    ${item.label}: ${item.value}`);

      // Signals absorbed during grouping. Printed because grouping must not
      // cost the reader the numbers — only the extra headline.
      for (const signal of finding.supportingSignals ?? []) {
        doc.text(`    Supporting signal — ${signal.summary}`);
        for (const item of signal.evidence) doc.text(`        ${item.label}: ${item.value}`);
      }

      // Three separate questions, never averaged: is the observation solid,
      // was there anything credible to measure it against, and do we know why.
      const basis = finding.confidenceBasis;
      if (basis) {
        doc.fillColor('#475467');
        doc.text(`    Evidence: ${basis.evidence} — ${basis.evidenceReason}`);
        doc.text(`    Benchmark: ${basis.benchmark} — ${basis.benchmarkReason}`);
        doc.text(`    Cause: ${basis.causal} — ${basis.causalReason}`);
        doc.fillColor('#000000');
      }
      // Printed, not footnoted. A finding without its limits reads as a
      // stronger claim than the data supports.
      for (const limitation of finding.limitations ?? []) doc.fillColor('#475467').text(`    — ${limitation}`).fillColor('#000000');
      doc.fontSize(10);
    }

    heading(doc, 'Industry comparison');
    const available = audit.benchmarks.filter((entry) => entry.available);
    if (available.length === 0) {
      doc.text(
        `No benchmark comparison is available for ${context.marketLabel ?? context.market}` +
          `${context.industryLabel ? ` / ${context.industryLabel}` : ''}.`,
      );
      doc.fontSize(9).fillColor('#475467').text(
        'Nothing is shown rather than a figure borrowed from a different market, platform or industry, which would not describe this account.',
      );
      doc.fillColor('#000000').fontSize(10);
    } else {
      for (const comparison of audit.benchmarks) {
        const label = METRIC_LABELS[comparison.metric as MetricKey] ?? comparison.metric;
        if (!comparison.available) continue;
        doc.moveDown(0.3).text(
          `${label}: ${num(comparison.actual)} vs benchmark ${num(comparison.benchmark)}` +
            ` (${comparison.assessment}, ${comparison.differencePct > 0 ? '+' : ''}${num(comparison.differencePct, 1)}%)`,
        );
        doc.fontSize(8).fillColor('#475467').text(
          `    Source: ${comparison.source.name} · ${comparison.source.collectionPeriod} · match precision: ${comparison.precision}`,
        );
        doc.fillColor('#000000').fontSize(10);
      }
    }
    for (const comparison of audit.benchmarks) {
      if (comparison.available) continue;
      const label = METRIC_LABELS[comparison.metric as MetricKey] ?? comparison.metric;
      doc.fontSize(9).fillColor('#475467').text(`${label}: not compared (${comparison.reason}).`).fillColor('#000000').fontSize(10);
    }

    heading(doc, 'What to do next');
    if (audit.recommendations.length === 0) doc.text('No recommendations follow from this file.');
    for (const recommendation of audit.recommendations) {
      doc.moveDown(0.5).fontSize(10).text(`[${recommendation.priority}] ${recommendation.title}`);
      doc.fontSize(9).text(recommendation.problem);
      for (const action of recommendation.suggestedActions) doc.text(`    • ${action}`);
      doc.text(`    ${recommendation.expectedOutcome}`);
      for (const limitation of recommendation.limitations ?? []) {
        doc.fillColor('#475467').text(`    — ${limitation}`).fillColor('#000000');
      }
      doc.fontSize(10);
    }

    heading(doc, 'How much of this we actually know');
    const confidence = audit.grade.confidence;
    doc.text(confidence.stateLabel);
    doc.fontSize(9).fillColor('#475467').text(confidence.stateExplanation).fillColor('#000000').fontSize(10);
    doc.moveDown(0.3);
    // Six separate dimensions, never averaged. A single figure would collapse
    // four problems with four different remedies into one number.
    for (const dimension of confidence.dimensions) {
      const value = dimension.value === null ? 'not measurable' : `${Math.round(dimension.value * 100)}%`;
      doc.text(`• ${dimension.label}: ${value} — ${dimension.explanation}`);
    }

    heading(doc, 'What was read from your file');
    const ing = audit.ingestion;
    doc.text(`Rows read: ${ing.rowsSeen}    accepted: ${ing.rowsAccepted}    dropped as totals: ${ing.rowsDroppedAsTotals}`);
    if (ing.droppedTotalsRows.length > 0) doc.text(`Totals rows removed: ${ing.droppedTotalsRows.join(', ')}`);
    if (ing.preamble.length > 0) doc.text(`Preamble skipped: ${ing.preamble.join(' | ')}`);
    doc.text(`Columns recognised: ${ing.columnsRecognized.join(', ') || 'none'}`);

    heading(doc, 'Data quality and scope');
    for (const warning of audit.dataWarnings) doc.moveDown(0.25).text(`• ${warning.message}`);
    for (const limitation of analysis.limitations) doc.moveDown(0.25).text(`• ${limitation}`);
    doc.moveDown(0.4).text(audit.scopeNote);

    doc.end();
  });
}
