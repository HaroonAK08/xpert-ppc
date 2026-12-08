/**
 * The queue module's public surface.
 *
 * Mongoose is an implementation detail that stops at this boundary: callers
 * depend on the `JobQueue` interface from `src/contracts/queue.ts`, and nothing
 * outside this directory imports a queue model. Swapping in BullMQ means
 * adding a sibling adapter and changing one construction site.
 */
export { QueueJob, ensureJobIndexes } from './job.model';
export type { JobAttrs, JobDocument } from './job.model';

export { MongoQueue, JOB_LEASE_MS } from './mongo-queue';
export type { MongoQueueOptions } from './mongo-queue';
