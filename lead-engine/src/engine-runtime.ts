import { env } from './config/env';
import { logger } from './infra/logger';
import { dispatchPendingEvents, registerAutomationHandlers } from './modules/automation';
import { recoverStuckEvents } from './modules/event';
import { MongoQueue } from './modules/queue';
import { processDueSteps, registerSequenceHandlers } from './modules/sequence';
import type { JobName, JobQueue } from './contracts';

/**
 * The engine's background work, as one startable unit.
 *
 * Extracted so the standalone worker and the in-process mode share a single
 * implementation. Two copies of claim-and-drain logic would drift, and the
 * shutdown ordering here is subtle enough that drift would be a silent
 * correctness bug rather than an obvious one.
 */

export function registerHandlers(queue: JobQueue): JobName[] {
  const registered: JobName[] = [];

  // Both handlers treat the job as a nudge and claim their own work
  // atomically. A job carrying a specific id would let two workers act on the
  // same row.
  registerAutomationHandlers(queue);
  registered.push('dispatch_event');

  registerSequenceHandlers(queue);
  registered.push('sweep_sequences');

  return registered;
}

/**
 * One pass of the work the engine owes.
 *
 * The queue alone is not enough: the outbox and the enrollment table are their
 * own work queues, and rows arrive there when a lead changes without anything
 * enqueueing a job to go and look. A process that only drained `queuejobs`
 * would poll an empty collection forever while events piled up unprocessed —
 * and would look perfectly healthy doing it.
 *
 * Both calls claim their own work atomically, so running this in several
 * processes at once is safe.
 */
export async function runEngineTick(): Promise<{ dispatched: number; sent: number }> {
  const [events, steps] = await Promise.all([
    dispatchPendingEvents().catch((error: unknown) => {
      logger.error({ err: error }, 'event dispatch failed');
      return { claimed: 0, dispatched: 0, failed: 0 };
    }),
    processDueSteps().catch((error: unknown) => {
      logger.error({ err: error }, 'sequence sweep failed');
      return { claimed: 0, sent: 0, denied: 0, failed: 0 };
    }),
  ]);

  if (events.dispatched > 0 || steps.sent > 0 || steps.denied > 0) {
    logger.info({ events, steps }, 'engine tick');
  }
  return { dispatched: events.dispatched, sent: steps.sent };
}

export type EngineRuntime = {
  queue: MongoQueue;
  /** Stop ticking, finish what is in flight, stop the queue. Idempotent. */
  stop: () => Promise<void>;
};

/**
 * Start the background engine. The caller owns the database connection and the
 * process lifecycle; this owns only its own timer and queue.
 */
export async function startEngine(options: { mode: 'worker' | 'in-process' }): Promise<EngineRuntime> {
  const queue = new MongoQueue();
  const handlers = registerHandlers(queue);

  // One sweep at boot. Anything a previous crash left mid-flight with a lapsed
  // lease is freed now rather than waiting out its lease — and an outbox event
  // stranded in `processing` is an automation chain that never ran.
  const [jobs, events] = await Promise.all([queue.recoverStuck(), recoverStuckEvents()]);
  if (jobs.released + jobs.dead > 0) logger.info({ ...jobs }, 'released jobs abandoned by a previous run');
  if (events.released > 0) logger.info({ ...events }, 'released outbox events abandoned by a previous run');

  await queue.start();

  // The in-flight promise is tracked so shutdown can await it. Firing these
  // with `void` meant a SIGTERM mid-tick abandoned a sequence step after its
  // ledger row was claimed but before the provider was called: the next sweep
  // fails closed on that row, so the step is never sent and leaves no `failed`
  // row to find it by.
  let inFlight: Promise<unknown> | null = null;
  const tick = (): void => {
    if (inFlight) return; // never overlap a tick with itself
    inFlight = runEngineTick().finally(() => {
      inFlight = null;
    });
  };

  const timer = setInterval(tick, env.WORKER_TICK_MS);
  // Unref'd so the timer alone cannot hold a process open; the server socket or
  // the mongoose connection is what keeps it alive.
  timer.unref();

  // Run once immediately so a restart picks up a backlog rather than waiting
  // out a full interval first.
  tick();

  logger.info(
    { mode: options.mode, workerId: queue.workerId, tickMs: env.WORKER_TICK_MS, handlers },
    'lead engine background work started',
  );

  let stopped = false;
  return {
    queue,
    async stop(): Promise<void> {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);

      // Order matters: let the current tick finish before the queue stops, or a
      // claimed-but-unsent sequence step is abandoned.
      try {
        await inFlight;
      } catch (error) {
        logger.error({ err: error }, 'engine tick failed during shutdown');
      }
      try {
        await queue.stop();
      } catch (error) {
        logger.error({ err: error }, 'queue stop failed');
      }
    },
  };
}
