import { Router } from 'express';
import { z } from 'zod';
import { assertPublicUrl, UnsafeUrlError } from '../security/public-url';

const OPEN_SEO_URL = process.env.OPENSEO_URL ?? 'http://localhost:3010';
const AUDIT_TIMEOUT_MS = 120_000;

const bodySchema = z.object({ url: z.string().trim().min(1).max(500) });

type OpenSeoCheck = {
  id: string;
  category: string;
  title: string;
  status: 'pass' | 'warn' | 'fail' | 'info';
  priority: 'high' | 'medium' | 'low';
  summary: string;
  recommendation?: string;
};

type OpenSeoReport = {
  url: string;
  finalUrl: string;
  score: number;
  grade: string;
  categories: { id: string; name: string; score: number; grade: string }[];
  checks: OpenSeoCheck[];
};

export const seoRouter = Router();

seoRouter.post('/seo/audit', async (req, res) => {
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a website URL.' });
    return;
  }

  let target: URL;
  try {
    target = assertPublicUrl(parsed.data.url);
  } catch (error) {
    const message = error instanceof UnsafeUrlError ? error.message : 'That URL cannot be audited.';
    res.status(400).json({ error: message });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUDIT_TIMEOUT_MS);
  try {
    const response = await fetch(`${OPEN_SEO_URL}/api/audit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: target.toString(), stream: false }),
      signal: controller.signal,
    });
    const payload = (await response.json()) as OpenSeoReport & { error?: string };
    if (!response.ok) {
      res.status(502).json({ error: payload.error ?? 'The audit service could not check that site.' });
      return;
    }
    res.json(toAudit(payload));
  } catch {
    res.status(502).json({ error: 'The audit service did not respond. Try again in a moment.' });
  } finally {
    clearTimeout(timer);
  }
});

function toAudit(report: OpenSeoReport) {
  const issues = report.checks
    .filter((check) => check.status === 'fail' || check.status === 'warn')
    .map((check) => ({
      title: check.title,
      status: check.status,
      priority: check.priority,
      category: check.category,
      found: check.summary,
      fix: check.recommendation ?? null,
    }));

  return {
    url: report.finalUrl || report.url,
    score: report.score,
    grade: report.grade,
    categories: report.categories.map((category) => ({
      name: category.name,
      score: category.score,
      grade: category.grade,
    })),
    issues,
    passed: report.checks.filter((check) => check.status === 'pass').length,
  };
}
