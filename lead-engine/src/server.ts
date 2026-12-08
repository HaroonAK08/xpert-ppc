import type { Server } from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { startEngine, type EngineRuntime } from './engine-runtime';
import { connectDatabase, disconnectDatabase } from './infra/db/connection';
import { logger } from './infra/logger';

async function main(): Promise<void> {
  await connectDatabase();
  const app = createApp();

  /**
   * The background engine, inside the API process.
   *
   * The current host supervises the web process and nothing else, so a separate
   * worker would have no restart story. Running it here means one process to
   * keep alive — at the cost of a sweep competing with request handling, and of
   * scaling the API scaling the engine with it. Set RUN_WORKER_IN_PROCESS=false
   * and run `npm run start:worker` separately once there is somewhere to
   * supervise it.
   *
   * Without this (or a standalone worker) the API still accepts leads and still
   * writes events — and nothing ever dispatches them. No automation runs, no
   * email sends, and the API looks perfectly healthy throughout.
   */
  let engine: EngineRuntime | null = null;
  if (env.RUN_WORKER_IN_PROCESS) {
    engine = await startEngine({ mode: 'in-process' });
  } else {
    logger.warn(
      'RUN_WORKER_IN_PROCESS is false — this process will not dispatch events or send sequence mail. ' +
        'A separate worker must be running, or the outbox will grow without being drained.',
    );
  }

  const server: Server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV, worker: env.RUN_WORKER_IN_PROCESS }, 'lead engine api listening');
  });
  installShutdown(server, engine);
}

/**
 * Stop accepting connections, stop the engine, then close the database.
 *
 * The engine stops before the database closes: a tick that loses its connection
 * mid-sweep can leave a claimed-but-unsent sequence step behind.
 */
function installShutdown(server: Server, engine: EngineRuntime | null): void {
  let closing = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      if (closing) return;
      closing = true;
      logger.info({ signal }, 'shutting down');

      // Generous enough for the engine's own drain budget to fit inside it,
      // or the force would pre-empt a graceful finish.
      const force = setTimeout(() => {
        logger.error('forced exit after shutdown timeout');
        process.exit(1);
      }, 15_000);
      force.unref();

      server.close(() => {
        void Promise.resolve(engine?.stop())
          .catch((error: unknown) => {
            logger.error({ err: error }, 'engine stop failed; disconnecting anyway');
          })
          .then(() => disconnectDatabase())
          .catch((error: unknown) => {
            logger.error({ err: error }, 'database disconnect failed');
          })
          .finally(() => process.exit(0));
      });
    });
  }
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, 'failed to start');
  process.exit(1);
});
