import { Router } from 'express';
import { z } from 'zod';
import { checkMailDns, fanout, FetchError, gradeTitle, scoreContent } from '../engines/page-tools';
import { UnsafeUrlError } from '../security/public-url';

export const pageToolsRouter = Router();

pageToolsRouter.post('/content-effort', async (req, res) => {
  await run(z.object({ url: z.string().min(1) }), req.body, res, ({ url }) => scoreContent(url));
});

pageToolsRouter.post('/title-grade', async (req, res) => {
  await run(z.object({ url: z.string().min(1), keyword: z.string().min(1).max(80) }), req.body, res, ({ url, keyword }) => gradeTitle(url, keyword));
});

pageToolsRouter.post('/fanout', async (req, res) => {
  await run(z.object({ url: z.string().min(1), keyword: z.string().min(2).max(80) }), req.body, res, ({ url, keyword }) => fanout(url, keyword));
});

pageToolsRouter.post('/email-dns', async (req, res) => {
  await run(z.object({ domain: z.string().min(3).max(253) }), req.body, res, ({ domain }) => checkMailDns(domain));
});

async function run<T>(schema: z.ZodType<T>, body: unknown, res: import('express').Response, work: (input: T) => Promise<unknown>) {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Check the fields and try again.' });
    return;
  }
  try {
    res.json(await work(parsed.data));
  } catch (error) {
    const message = error instanceof UnsafeUrlError || error instanceof FetchError ? error.message : 'The check failed.';
    res.status(422).json({ error: message });
  }
}
