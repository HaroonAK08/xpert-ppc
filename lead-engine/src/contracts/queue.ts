/**
 * ORCHESTRATOR-OWNED. The seam that lets the Mongo adapter ship now and BullMQ
 * replace it later without touching a line of business logic. Both adapters pass
 * the same test suite.
 */
import type { JobStatus } from './enums';

export const JOB_NAMES = ['dispatch_event', 'run_automation', 'send_sequence_step', 'sweep_sequences'] as const;
export type JobName = (typeof JOB_NAMES)[number];

export type JobPayloads = {
  dispatch_event: { eventId: string };
  run_automation: { eventId: string; ruleId: string };
  send_sequence_step: { enrollmentId: string; stepIndex: number };
  sweep_sequences: Record<string, never>;
};

export type Job<N extends JobName = JobName> = {
  id: string;
  name: N;
  payload: JobPayloads[N];
  attempts: number;
  maxAttempts: number;
};

export type EnqueueOptions = {
  /** Delay before the job becomes eligible. */
  delayMs?: number;
  /**
   * Enqueueing the same key twice is a no-op. This is how a retried HTTP request
   * or a redelivered webhook avoids producing two of the same job.
   */
  dedupeKey?: string;
  maxAttempts?: number;
};

export type JobHandler<N extends JobName = JobName> = (job: Job<N>) => Promise<void>;

export interface JobQueue {
  enqueue<N extends JobName>(name: N, payload: JobPayloads[N], options?: EnqueueOptions): Promise<string>;
  /** Registers the handler for a job name. One handler per name. */
  process<N extends JobName>(name: N, handler: JobHandler<N>): void;
  /** Begin consuming. Safe to run in several processes at once. */
  start(): Promise<void>;
  /** Stop consuming and let in-flight jobs finish. */
  stop(): Promise<void>;
  /** Counts by status. On the interface so observability does not require the concrete adapter. */
  stats(): Promise<Record<JobStatus, number>>;
  /**
   * Release jobs whose worker died holding a lease. Returns how many were
   * recovered. A BullMQ adapter satisfies this with its stalled-job check.
   */
  recoverStuck(): Promise<{ released: number; dead: number }>;
}

/** Exponential backoff with a ceiling: 1m, 5m, 25m, 2h, 10h. */
export function backoffMs(attempt: number): number {
  const base = 60_000;
  return Math.min(base * 5 ** Math.max(0, attempt - 1), 10 * 60 * 60 * 1000);
}

export const DEFAULT_MAX_ATTEMPTS = 5;
