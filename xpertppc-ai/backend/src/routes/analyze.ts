import { Router } from 'express';
import multer from 'multer';
import { config, platformFromSlug, resolveConfiguration, toAuditContext, type ResolvedConfiguration } from '../config';
import { buildAuditReport, type AuditReport } from '../engines/audit-report';
import { ReportError } from '../engines/parse-report';
import { renderReport } from '../engines/report-pdf';
import { saveReport } from '../models';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxUploadBytes,
    files: 1,
    // Multer's defaults allow unlimited text fields. The form sends six.
    fields: 12,
    fieldSize: 4096,
  },
});

export const analyzeRouter = Router();

analyzeRouter.post('/google-ads/analyze', upload.single('file'), async (req, res) => {
  await handleUpload('google-ads', req, res);
});

analyzeRouter.post('/meta-ads/analyze', upload.single('file'), async (req, res) => {
  await handleUpload('meta-ads', req, res);
});

/**
 * Nothing in a CSV states its market, industry or currency, so the uploader
 * does. Every one of those values goes through `resolveConfiguration`, which
 * REJECTS what it does not recognise.
 *
 * The previous behaviour coerced: an unknown market became `global_us`, an
 * unknown industry became null. A typo in an API call therefore produced a
 * confident report about a market the caller had not asked for, with nothing
 * in the output saying so.
 */
function configurationFrom(req: import('express').Request, platformSlug: 'google-ads' | 'meta-ads') {
  const raw = (req.body ?? {}) as Record<string, unknown>;
  return resolveConfiguration({
    platform: platformFromSlug(platformSlug)?.id,
    market: raw.market,
    industry: raw.industry,
    subcategory: raw.subcategory,
    currency: raw.currency,
    campaignType: raw.campaignType,
    reportingPeriod: raw.reportingPeriod,
  });
}

/** The API shape. One object, built once, served and stored identically. */
function toPayload(audit: AuditReport, reportId: string | null) {
  return {
    ...audit.analysis,
    reportId,
    audit: {
      context: audit.context,
      grade: audit.grade,
      confidence: audit.grade.confidence,
      benchmarks: audit.benchmarks,
      findings: audit.findings,
      recommendations: audit.recommendations,
      dataWarnings: audit.dataWarnings,
      reportingPeriod: audit.reportingPeriod,
      // Counts about the INPUT, kept apart from findings about the account.
      ingestion: audit.ingestion,
      provenance: audit.provenance,
      // Engine, rules, dataset and config versions plus the input fingerprint,
      // so "the grade changed" has an answer instead of a shrug.
      stamp: audit.stamp,
      configurationNotices: audit.configurationNotices,
      datasetVersion: audit.datasetVersion,
      scopeNote: audit.scopeNote,
      generatedAt: audit.generatedAt,
    },
  };
}

async function handleUpload(
  tool: 'google-ads' | 'meta-ads',
  req: import('express').Request,
  res: import('express').Response,
): Promise<void> {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Upload a CSV file in the "file" field.' });
    return;
  }
  if (!/\.csv$/i.test(file.originalname) && file.mimetype !== 'text/csv') {
    res.status(400).json({ error: 'Only CSV files are accepted.' });
    return;
  }

  const resolved = configurationFrom(req, tool);
  if (!resolved.ok) {
    // 400, with the field each problem belongs to, so the form can show the
    // message next to the control the user has to change.
    res.status(400).json({
      error: resolved.issues[0]?.message ?? 'The selected configuration is not supported.',
      issues: resolved.issues,
    });
    return;
  }

  const asPdf = req.query.format === 'pdf';

  let audit: AuditReport;
  try {
    audit = buildAuditReport({
      csv: decodeCsv(file.buffer),
      reference: safeTitle(file.originalname),
      config: resolved.config,
    });
  } catch (error) {
    if (error instanceof ReportError) {
      res.status(422).json({ error: error.message });
      return;
    }
    // Anything else is OUR defect, not the user's file. Returning 422 here
    // told people to re-export a perfectly good CSV while a server bug went
    // unlogged.
    console.error('[analyze] unhandled failure', {
      tool,
      bytes: file.size,
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    res.status(500).json({ error: 'The report could not be generated. This is a problem on our side, not with your file.' });
    return;
  }

  // Saved once, in the shape the API serves. A PDF request no longer writes a
  // second 30-day record the user is never shown.
  const reportId = asPdf ? null : await saveReport(tool, safeTitle(file.originalname), toPayload(audit, null)).catch(() => null);

  if (asPdf) {
    const pdf = await renderReport(audit);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="xpertppc-report.pdf"');
    res.send(pdf);
    return;
  }

  res.json(toPayload(audit, reportId));
}

/**
 * The uploaded filename, made safe to store and display.
 *
 * It is attacker-controlled, unbounded, and ends up as the heading of a saved
 * report. React escapes it so there is no injection, but an unbounded string
 * in a database field and an `<h1>` is still somebody else's decision about
 * our UI.
 */
function safeTitle(originalName: string): string {
  const cleaned = originalName
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '-')
    .trim();
  return (cleaned.length > 0 ? cleaned : 'campaign-report.csv').slice(0, 120);
}

/**
 * Bytes to text.
 *
 * UTF-8 with or without a BOM covers every export we have seen, but Excel on
 * Windows will happily save UTF-16, and decoding that as UTF-8 produced a
 * string full of NUL bytes and the misleading error "No campaign column
 * found". Detecting the BOM costs two bytes and removes a whole class of
 * confusing failure.
 */
function decodeCsv(buffer: Buffer): string {
  if (buffer.length >= 2) {
    if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.toString('utf16le');
    if (buffer[0] === 0xfe && buffer[1] === 0xff) return Buffer.from(buffer).swap16().toString('utf16le');
  }

  const utf8 = buffer.toString('utf8');
  // U+FFFD is Node telling us the bytes were not UTF-8. Excel on Windows still
  // writes Latin-1, and decoding it as UTF-8 turns every accented campaign name
  // into replacement characters that then fail to match anything.
  if (!utf8.includes('\uFFFD')) return utf8;
  return buffer.toString('latin1');
}

export type { ResolvedConfiguration };
