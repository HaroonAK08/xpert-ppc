import { Router } from 'express';
import { databaseState } from '../../infra/db/connection';
import { ok } from '../respond';

export const healthRouter: Router = Router();

/** Liveness: the process is up. Must not touch dependencies. */
healthRouter.get('/health', (_req, res) => {
  ok(res, { status: 'ok', uptime: Math.round(process.uptime()) });
});

/** Readiness: it can actually serve traffic. A load balancer reads this one. */
healthRouter.get('/ready', (_req, res) => {
  const database = databaseState();
  const ready = database === 'connected';
  res.status(ready ? 200 : 503).json({ data: { ready, database } });
});
