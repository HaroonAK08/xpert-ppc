import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { config } from './config';
import { analyzeRouter } from './routes/analyze';
import { configRouter } from './routes/config';
import { aiRouter } from './routes/ai';
import { keywordRouter } from './routes/keywords';
import { pageToolsRouter } from './routes/page-tools';
import { recordsRouter } from './routes/records';
import { seoRouter } from './routes/seo';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins }));
  app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use(express.json({ limit: '20kb' }));
  app.use('/api/v1', configRouter);
  app.use('/api/v1', analyzeRouter);
  app.use('/api/v1', seoRouter);
  app.use('/api/v1', aiRouter);
  app.use('/api/v1', keywordRouter);
  app.use('/api/v1', pageToolsRouter);
  app.use('/api/v1', recordsRouter);

  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (isMulterLimit(error)) {
      res.status(413).json({ error: `The file is larger than ${config.maxUploadBytes / 1024 / 1024} MB.` });
      return;
    }
    // Logged rather than silently converted into a message blaming the file.
    console.error('[api] unhandled error', {
      path: _req.path,
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    res.status(500).json({ error: 'Something went wrong while reading the report.' });
  });

  return app;
}

function isMulterLimit(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'LIMIT_FILE_SIZE';
}
