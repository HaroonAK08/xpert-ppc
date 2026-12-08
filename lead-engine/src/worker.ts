import { env } from './config/env';
import { startEngine, type EngineRuntime } from './engine-runtime';
import { connectDatabase, disconnectDatabase } from './infra/db/connection';
import { logger } from './infra/logger';

/**
 * The standalone worker.
 *
 * Only needed when the API runs with RUN_WORKER_IN_PROCESS=false — which is the
 * right split once there is a host that supervises more than one process. The
 * lifecycle itself lives in `engine-runtime.ts` so both modes share it.
 */
export { registerHandlers, runEngineTick } from './engine-runtime';

async function main(): Promise<void> {
  await connectDatabase();
  const engine = await startEngine({ mode: 'worker' });
  logger.info({ env: env.NODE_ENV }, 'lead engine worker running');
  installShutdown(engine);
}

function installShutdown(engine: EngineRuntime): void {
  let closing = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      if (closing) return;
      closing = true;
      logger.info({ signal }, 'worker shutting down');

      const force = setTimeout(() => {
        logger.error('forced exit after shutdown timeout');
        process.exit(1);
      }, 15_000);
      force.unref();

      void engine
        .stop()
        .catch((error: unknown) => {
          logger.error({ err: error }, 'engine stop failed; disconnecting anyway');
        })
        .then(() => disconnectDatabase())
        .catch((error: unknown) => {
          logger.error({ err: error }, 'database disconnect failed');
        })
        .finally(() => process.exit(0));
    });
  }
}

// Only boot when this file IS the process. Importing it must not start a worker.
if (require.main === module) {
  main().catch((error: unknown) => {
    logger.fatal({ err: error }, 'worker failed to start');
    process.exit(1);
  });
}
