import { Router } from 'express';
import { z } from 'zod';
import { connectDatabase, LeadModel, ReportModel } from '../models';
import { renderReport } from '../engines/report-pdf';
import type { AuditReport } from '../engines/audit-report';

const leadSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(200),
  company: z.string().trim().max(160).default(''),
  service: z.string().trim().min(1).max(120),
  message: z.string().trim().max(2000).default(''),
  sourceTool: z.string().trim().min(1).max(60),
});

export const recordsRouter = Router();

recordsRouter.post('/leads', async (req, res) => {
  const parsed = leadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter your name, a valid email, and the service you want help with.' });
    return;
  }

  const database = connectDatabase();
  if (!database) {
    res.status(503).json({ error: 'Lead storage is not configured, so the request was not saved.' });
    return;
  }

  await database;
  await LeadModel.create(parsed.data);
  res.status(201).json({ saved: true });
});

recordsRouter.get('/reports/:id', async (req, res) => {
  if (!connectDatabase()) {
    res.status(404).json({ error: 'Report storage is not configured.' });
    return;
  }
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }

  const report = await ReportModel.findById(req.params.id).lean<{ tool: string; title: string; result: unknown; createdAt: Date }>();
  if (!report) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  res.json({ tool: report.tool, title: report.title, result: report.result, createdAt: report.createdAt });
});

/**
 * The PDF of a report that was already computed.
 *
 * The download used to re-POST the file and run the entire analysis again —
 * a second parse, a second grade, a second benchmark pass, a second stored
 * record the user was never shown, and a `generatedAt` that disagreed with the
 * one on screen. Worse, it re-read whatever file was in the input at that
 * moment, which need not be the file being displayed.
 *
 * Rendering the stored payload makes the PDF and the page the same report by
 * construction, not by coincidence.
 */
recordsRouter.get('/reports/:id/pdf', async (req, res) => {
  if (!connectDatabase()) {
    res.status(404).json({ error: 'Report storage is not configured.' });
    return;
  }
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }

  const stored = await ReportModel.findById(req.params.id).lean<{ title: string; result: StoredPayload }>();
  if (!stored?.result?.audit) {
    // A payload saved before the audit layers existed cannot be rendered as
    // the current report, and rendering a partial one under the same heading
    // would be worse than saying so.
    res.status(404).json({ error: 'That report was saved in an older format and cannot be exported as a PDF.' });
    return;
  }

  try {
    const pdf = await renderReport(fromStored(stored.result));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="xpertppc-report.pdf"');
    res.send(pdf);
  } catch (error) {
    console.error('[reports] pdf render failed', {
      id: req.params.id,
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ error: 'The PDF could not be created from this saved report.' });
  }
});

/** The stored API payload: the analysis at the top level, the audit beneath it. */
type StoredPayload = Record<string, unknown> & { audit?: Record<string, unknown> };

/** Rebuilds the audit object the renderer expects from the stored payload. */
function fromStored(payload: StoredPayload): AuditReport {
  const { audit, reportId: _reportId, ...analysis } = payload;
  return { ...(audit as object), analysis } as unknown as AuditReport;
}
